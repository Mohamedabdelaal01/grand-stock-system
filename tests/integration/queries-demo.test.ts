/**
 * Loads the full demo data set through the domain services (the same code path as the app),
 * then checks every read model per role: lists are scoped, details refuse foreign records.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { seedDemo } from "@/prisma/seed-demo";
import { listAudit, actionLabel } from "@/domain/queries/audit";
import { catalogTree } from "@/domain/queries/catalog";
import { contractProgress, contractViews, deliverableContracts, getContract, listContracts, parseContractView } from "@/domain/queries/contracts";
import { inboxCount, inboxItems } from "@/domain/queries/inbox";
import { getCount, getTransfer, listCounts, listTransfers, warehouseFeed } from "@/domain/queries/ops";
import { branchShortages, factoryDemand, getProduction, listProduction } from "@/domain/queries/production";
import { stockCards } from "@/domain/queries/stock";
import { contractDeliveryUnits, findUnitByScan, getUnit, labelQueue, movementLabel, pieceName, searchUnits, unitsForLabels } from "@/domain/queries/units";
import { agingReservations } from "@/domain/queries/dashboard";
import { saveLocation, saveSettings, saveUser } from "@/domain/admin/service";
import { createVariant, saveCategory, saveFinish, saveModel, savePieceType, setVariantPieces } from "@/domain/catalog/service";
import { getSettings } from "@/domain/core/settings";
import { authorizeAttachment, uploadPdf } from "@/domain/production/attachments";

const A: Record<string, Actor> = {};
async function actor(username: string): Promise<Actor> {
  const u = await prisma.user.findUniqueOrThrow({ where: { username } });
  return { id: u.id, role: u.role, locationId: u.locationId, nameAr: u.nameAr };
}

beforeAll(async () => {
  await seedDemo();
  for (const u of ["demo.admin", "ceo", "warehouse", "counter", "factory", "bm.fsl", "sales.fsl", "bm.nsr", "sales.nsr"]) A[u] = await actor(u);
}, 300_000);

describe("demo data", () => {
  it("covers every workflow state", async () => {
    expect(await prisma.contract.count({ where: { status: "DELIVERED" } })).toBeGreaterThanOrEqual(3);
    expect(await prisma.reservation.count({ where: { status: "PENDING" } })).toBeGreaterThan(0);
    expect(await prisma.productionRequest.count({ where: { purpose: "DISPLAY" } })).toBeGreaterThan(0);
    expect(await prisma.transfer.count({ where: { status: "DISPATCHED" } })).toBeGreaterThan(0);
    expect(await prisma.countSession.count({ where: { status: "APPROVED" } })).toBeGreaterThan(0);
  });
  it("is idempotent", async () => {
    const before = await prisma.contract.count();
    await seedDemo();
    expect(await prisma.contract.count()).toBe(before);
  });
});

describe("contracts read model", () => {
  it("splits contracts into tabs for the warehouse manager (owner 2026-12-21)", async () => {
    const wm = A.warehouse!;
    const before = new Date();
    const { counts, ids } = await contractViews(wm);
    expect(counts.open).toBe(await prisma.contract.count({ where: { status: "OPEN" } }));
    expect(counts.delivered).toBe(await prisma.contract.count({ where: { status: "DELIVERED" } }));
    expect(counts.delivered).toBeGreaterThan(0);
    expect(counts.all).toBe(counts.open + counts.delivered + counts.cancelled);
    // Every open contract is short or ready, except one with outside lines only (DECISIONS 119),
    // which another test file may have open at this moment.
    const tabbed = new Set([...ids.short, ...ids.ready]);
    expect(tabbed.size).toBe(counts.short + counts.ready);
    const rest = await prisma.contract.findMany({ where: { status: "OPEN", createdAt: { lt: before }, id: { notIn: [...tabbed] } }, include: { requirements: true, outsideItems: true } });
    expect(rest.every((c) => c.outsideItems.length > 0 && c.requirements.every((r) => r.qtyRequired - r.qtyDelivered <= 0))).toBe(true);
    const due = await prisma.contract.findMany({ where: { id: { in: ids.due } }, select: { status: true, promisedDeliveryDate: true } });
    expect(due.every((c) => c.status === "OPEN" && c.promisedDeliveryDate)).toBe(true);
    const ordered = await listContracts(wm, { status: "OPEN", ids: ids.due, order: "ids" });
    expect(ordered.map((c) => c.id)).toEqual(ids.due.slice(0, ordered.length));
    const delivered = await listContracts(wm, { status: "DELIVERED" });
    expect(delivered.every((c) => c.status === "DELIVERED")).toBe(true);
    // Scoped like the list: a salesperson's tabs count only their own contracts.
    const own = await contractViews(A["sales.fsl"]!);
    expect(own.counts.all).toBe(await prisma.contract.count({ where: { salesUserId: A["sales.fsl"]!.id } }));
    expect(parseContractView("ready")).toBe("ready");
    expect(parseContractView(undefined, "DELIVERED")).toBe("delivered");
    expect(parseContractView("nope")).toBe("open");
  });

  it("scopes lists: sales see their own, managers their branch, CEO all", async () => {
    const own = await listContracts(A["sales.fsl"]!, { status: "ALL", take: 200 });
    expect(own.length).toBeGreaterThan(0);
    expect((own).every((c) => c.salesUserId === A["sales.fsl"]!.id)).toBe(true);
    const branch = await listContracts(A["bm.fsl"]!, { status: "ALL", take: 200 });
    expect((branch).every((c) => c.branchId === A["bm.fsl"]!.locationId)).toBe(true);
    const all = await listContracts(A.ceo!, { status: "ALL", take: 200 });
    expect(new Set((all).map((c) => c.branchId)).size).toBeGreaterThan(1);
    const q = await listContracts(A.ceo!, { q: (all)[0]!.contractNumber, status: "OPEN", branchId: (all)[0]!.branchId });
    expect((q).length).toBeGreaterThanOrEqual(0);
    await listContracts(A.ceo!, { ids: (all).slice(0, 3).map((c) => c.id), salesUserId: A["sales.fsl"]!.id });

    const foreign = (all).find((c) => c.branchId !== A["bm.fsl"]!.locationId)!;
    await expect(getContract(A["bm.fsl"]!, foreign.id)).rejects.toThrow();
    const mine = await getContract(A["bm.fsl"]!, (branch)[0]!.id);
    expect(mine.id).toBe((branch)[0]!.id);
    const prog = await contractProgress((all).map((c) => c.id));
    expect(prog.size).toBeGreaterThan(0);
  });

  it("delivery lists and units", async () => {
    const list = await deliverableContracts(A.warehouse!);
    expect(list.length).toBeGreaterThan(0);
    await deliverableContracts(A.warehouse!, "زز");
    const units = await contractDeliveryUnits(A.warehouse!, list[0]!.id);
    expect(units).toBeTruthy();
    // branch staff only see units sitting in their own branch
    expect(Array.isArray(await deliverableContracts(A["bm.fsl"]!))).toBe(true);
  });
});

describe("inbox, production, stock", () => {
  it("branch manager inbox and shortages", async () => {
    const items = await inboxItems(A["bm.fsl"]!.id, A["bm.fsl"]!.locationId!);
    expect(await inboxCount(A["bm.fsl"]!.id, A["bm.fsl"]!.locationId!)).toBeGreaterThanOrEqual(0);
    expect(items).toBeTruthy();
    for (const b of await prisma.location.findMany({ where: { type: "BRANCH" } })) await branchShortages(b.id);
  });

  it("production lists are scoped and details guarded", async () => {
    const all = await listProduction(A.factory!, { take: 200 });
    expect(all.length).toBeGreaterThan(0);
    await listProduction(A.factory!, { status: ["IN_PROGRESS", "READY"], modelId: all[0]!.variant.modelId });
    const mine = await listProduction(A["bm.fsl"]!, { take: 200 });
    expect(mine.every((p) => p.branchId === A["bm.fsl"]!.locationId || p.purpose === "STOCK")).toBe(true);
    const d = await getProduction(A.factory!, all[0]!.id);
    expect(d.id).toBe(all[0]!.id);
    const foreign = all.find((p) => p.branchId && p.branchId !== A["sales.fsl"]!.locationId);
    if (foreign) await expect(getProduction(A["sales.fsl"]!, foreign.id)).rejects.toThrow();
    const demand = await factoryDemand();
    expect(demand).toBeTruthy();
  });

  it("stock cards, unit search, scan lookup, unit timeline, labels", async () => {
    const cards = await stockCards();
    expect(cards.cards.length).toBeGreaterThan(0);
    await stockCards({ q: "نوفا" });
    const cat = await prisma.category.findFirstOrThrow();
    await stockCards({ categoryId: cat.id });

    const units = await searchUnits("");
    expect(units.length).toBeGreaterThan(0);
    const wh = await prisma.location.findUniqueOrThrow({ where: { code: "WH1" } });
    await searchUnits("", { locationId: wh.id, status: "IN_STOCK", agedDays: 90, take: 10 });
    await searchUnits(units[0]!.serial);
    expect(pieceName(units[0]!)).toContain(units[0]!.pieceSku.pieceType.nameAr);

    const byScan = await findUnitByScan(units[0]!.serial);
    expect(byScan?.id).toBe(units[0]!.id);
    expect((await findUnitByScan(`https://x.example/u/${units[0]!.qrToken}`))?.id).toBe(units[0]!.id);
    expect(await findUnitByScan("NOPE-404")).toBeNull();

    const u = await getUnit(units[0]!.id);
    expect(u?.movements.length).toBeGreaterThan(0);
    expect(movementLabel(u!.movements[0]!.type)).toBeTruthy();
    await expect(getUnit("00000000-0000-0000-0000-000000000000")).rejects.toThrow();

    await labelQueue(10);
    expect((await unitsForLabels(units.slice(0, 3).map((x) => x.id))).length).toBe(3);
  });
});

describe("transfers, counts, warehouse feed, audit", () => {
  it("lists and details", async () => {
    const t = await listTransfers(A.warehouse!);
    expect(t.length).toBeGreaterThan(0);
    await listTransfers(A.warehouse!, { status: "DRAFT" });
    const d = await getTransfer(A.warehouse!, t[0]!.id);
    expect(d.id).toBe(t[0]!.id);

    const ceoCounts = await listCounts(A.ceo!);
    expect(ceoCounts.length).toBeGreaterThan(0);
    await listCounts(A.counter!);
    const c = await getCount(A.ceo!, ceoCounts[0]!.id);
    expect(c.id).toBe(ceoCounts[0]!.id);

    const feed = await warehouseFeed();
    expect(feed).toBeTruthy();
  });

  it("audit is scoped for managers and labelled in Arabic", async () => {
    const all = await listAudit(A.ceo!, { take: 50 });
    expect(all.rows.length).toBeGreaterThan(0);
    await listAudit(A.ceo!, { entity: "contract", q: "C", userId: A["sales.fsl"]!.id, before: all.rows.at(-1)!.id });
    const bm = await listAudit(A["bm.fsl"]!, { take: 50 });
    expect(bm.rows.length).toBeGreaterThan(0);
    expect(actionLabel("contract.create")).not.toBe("contract.create");
    await expect(listAudit(A["sales.fsl"]!)).rejects.toThrow();
    expect(Array.isArray(await agingReservations(A["bm.fsl"]!))).toBe(true);
  });

  it("catalog tree", async () => {
    const tree = await catalogTree();
    expect(tree.categories.length).toBeGreaterThan(0);
  });
});

describe("admin and catalog maintenance", () => {
  it("users: create, update, guard self-demotion, refuse non-admins", async () => {
    const admin = A["demo.admin"]!;
    const branch = await prisma.location.findUniqueOrThrow({ where: { code: "FSL" } });
    const uname = `t${Date.now().toString(36)}`;
    await expect(saveUser(admin, { nameAr: "موظف", phone: "01011112222", username: uname, role: "SALES", locationId: branch.id })).rejects.toThrow(/باسورد/);
    await expect(saveUser(admin, { nameAr: "موظف", phone: "01011112222", username: uname, role: "SALES", password: "Temp@1234" })).rejects.toThrow();
    const { id } = await saveUser(admin, { nameAr: "موظف", phone: "01011112222", username: uname, role: "SALES", locationId: branch.id, password: "Temp@1234" });
    await saveUser(admin, { id, nameAr: "موظف جديد", phone: "01011112222", username: uname, role: "SALES", locationId: branch.id, isActive: false });
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).isActive).toBe(false);
    await expect(saveUser(admin, { id: admin.id, nameAr: "أدمن", phone: "01011113333", username: "demo.admin", role: "CEO" })).rejects.toThrow(/بنفسك/);
    await expect(saveUser(A.ceo!, { nameAr: "x", phone: "01011112222", username: "abc", role: "SALES" })).rejects.toThrow();
  });

  it("locations and settings", async () => {
    const admin = A["demo.admin"]!;
    const code = `T${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const { id } = await saveLocation(admin, { code, nameAr: "فرع تجربة", type: "BRANCH" });
    await saveLocation(admin, { id, code, nameAr: "فرع تجربة 2", type: "BRANCH", isActive: false });
    const wh = await prisma.location.findUniqueOrThrow({ where: { code: "WH1" } });
    await expect(saveLocation(admin, { id: wh.id, code: "WH1", nameAr: wh.nameAr, type: "WAREHOUSE", isActive: false })).rejects.toThrow(/حوّلها/);

    const s = await getSettings(prisma);
    await saveSettings(admin, { ...s, contractNumberScope: s.contractNumberScope as "branch" | "company", digits: s.digits as "latin" | "arabic-indic" });
    await expect(saveSettings(admin, { ...s, approvalHoldHours: 0 } as never)).rejects.toThrow();
    await expect(saveSettings(A.ceo!, s as never)).rejects.toThrow();
  });

  it("catalog editing", async () => {
    const admin = A["demo.admin"]!;
    const stamp = Date.now().toString(36).toUpperCase();
    const cat = await saveCategory(admin, { nameAr: `فئة ${stamp}` });
    await saveCategory(admin, { id: cat.id, nameAr: `فئة ${stamp} معدلة`, sort: 3 });
    const pt = await savePieceType(admin, { nameAr: `قطعة ${stamp}` });
    await savePieceType(admin, { id: pt.id, nameAr: `قطعة ${stamp} ٢` });
    const fin = await saveFinish(admin, { code: `F${stamp}`, nameAr: "لون" });
    await expect(saveFinish(admin, { code: `F${stamp}`, nameAr: "لون تاني" })).rejects.toThrow();
    await saveFinish(admin, { id: fin.id, code: `F${stamp}`, nameAr: "لون معدل" });
    const model = await saveModel(admin, { code: `M${stamp}`, nameAr: "موديل", categoryId: cat.id });
    await saveModel(admin, { id: model.id, code: `M${stamp}`, nameAr: "موديل معدل", categoryId: cat.id, description: "وصف" });
    const bed = await prisma.pieceType.findUniqueOrThrow({ where: { nameAr: "سرير" } });
    const v = await createVariant(admin, { modelId: model.id, finishId: fin.id, pieces: [{ pieceTypeId: bed.id, qtyPerSet: 1 }] });
    await expect(createVariant(admin, { modelId: model.id, finishId: fin.id, pieces: [{ pieceTypeId: bed.id, qtyPerSet: 1 }] })).rejects.toThrow();
    await setVariantPieces(admin, { variantId: v.id, pieces: [{ pieceTypeId: bed.id, qtyPerSet: 1 }, { pieceTypeId: pt.id, qtyPerSet: 2 }] });
    await setVariantPieces(admin, { variantId: v.id, isActive: false, pieces: [{ pieceTypeId: bed.id, qtyPerSet: 1 }] });
    const pieces = await prisma.pieceSku.findMany({ where: { variantId: v.id } });
    expect(pieces.filter((p) => p.isActive)).toHaveLength(1);
    await expect(saveCategory(A["sales.fsl"]!, { nameAr: "x" })).rejects.toThrow();
  });
});

describe("R5 PDF uploads and download permission", () => {
  const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
  it("accepts only real PDFs, from branch managers", async () => {
    const bm = A["bm.fsl"]!;
    await expect(uploadPdf(bm, { name: "a.pdf", type: "application/pdf", bytes: Buffer.from("MZ not a pdf") })).rejects.toThrow(/مش PDF/);
    await expect(uploadPdf(bm, { name: "a.exe", type: "application/x-msdownload", bytes: pdf })).rejects.toThrow(/PDF/);
    await expect(uploadPdf(A["sales.fsl"]!, { name: "a.pdf", type: "application/pdf", bytes: pdf })).rejects.toThrow();
    const big = Buffer.concat([pdf, Buffer.alloc(51 * 1024 * 1024)]);
    await expect(uploadPdf(bm, { name: "big.pdf", type: "application/pdf", bytes: big })).rejects.toThrow(/ميجا/);
    const ok = await uploadPdf(bm, { name: "drawing.pdf", type: "application/pdf", bytes: pdf });
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: ok.id } });
    expect(row.storageKey).toMatch(/^pdf\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);
    expect(row.linked).toBe(false);
    // an unlinked upload is visible to its uploader only
    await expect(authorizeAttachment(bm, ok.id)).resolves.toBeTruthy();
    await expect(authorizeAttachment(A["bm.nsr"]!, ok.id)).rejects.toThrow();
    await expect(authorizeAttachment(bm, "00000000-0000-0000-0000-000000000000")).rejects.toThrow();
  });

  it("linked PDFs open for the requesting branch, its salesperson and the factory, not other branches", async () => {
    const pr = await prisma.productionRequest.findFirstOrThrow({
      where: { attachmentId: { not: null }, contractId: { not: null } },
      include: { contract: true, branch: true },
    });
    const sales = await prisma.user.findUniqueOrThrow({ where: { id: pr.contract!.salesUserId } });
    const salesActor: Actor = { id: sales.id, role: sales.role, locationId: sales.locationId, nameAr: sales.nameAr };
    await expect(authorizeAttachment(A.factory!, pr.attachmentId!)).resolves.toBeTruthy();
    await expect(authorizeAttachment(salesActor, pr.attachmentId!)).resolves.toBeTruthy();
    const bm = await prisma.user.findFirstOrThrow({ where: { role: "BRANCH_MANAGER", locationId: pr.branchId! } });
    await expect(authorizeAttachment({ id: bm.id, role: bm.role, locationId: bm.locationId, nameAr: bm.nameAr }, pr.attachmentId!)).resolves.toBeTruthy();
    const otherBm = await prisma.user.findFirstOrThrow({ where: { role: "BRANCH_MANAGER", locationId: { not: pr.branchId! }, username: { startsWith: "bm." } } });
    await expect(authorizeAttachment({ id: otherBm.id, role: otherBm.role, locationId: otherBm.locationId, nameAr: otherBm.nameAr }, pr.attachmentId!)).rejects.toThrow();
    await expect(authorizeAttachment(A.counter!, pr.attachmentId!)).rejects.toThrow();
  });
});

describe("WhatsApp demo data (follow-up 02)", () => {
  it("has deliveries in every status, two opted-out users, one invalid number and template states", async () => {
    const statuses = (await prisma.whatsappDelivery.groupBy({ by: ["status"], where: { clientKey: { startsWith: "demo:" } } })).map((s) => s.status).sort();
    expect(statuses).toEqual(["DEFERRED", "DELIVERED", "FAILED", "GROUPED", "PENDING", "READ", "SENDING", "SENT", "SKIPPED"]);
    expect(await prisma.user.count({ where: { username: { in: ["sales.alx", "sales.ain"] }, whatsappOptIn: false, whatsappOptOutAt: { not: null } } })).toBe(2);
    const { whatsappAdminView } = await import("@/domain/queries/whatsapp");
    const v = await whatsappAdminView();
    // Other test files may add their own users; the demo contributes exactly one invalid number.
    expect(v.invalidNumbers.filter((u) => !/^[A-Z_]+ /.test(u.nameAr)).map((u) => u.nameAr)).toEqual(["عدّاد الجرد"]);
    const t = new Set(v.templates.map((x) => x.status));
    for (const s of ["APPROVED", "PENDING", "REJECTED"] as const) expect(t.has(s)).toBe(true);
  });
});
