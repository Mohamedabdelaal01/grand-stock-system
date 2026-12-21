import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, cancelContract, cancelReservation, decideReservation, updatePromisedDate } from "@/domain/contracts/service";
import {
  advanceProduction,
  cancelProduction,
  createProductionRequest,
  receiveProduction,
  setFactoryInfo,
  setProductionSupplier,
  orderFromSupplier,
  changeDateFromSupplier,
} from "@/domain/production/service";
import { promisedDateChanges } from "@/domain/queries/promised-date";
import { acceptFreedOffer } from "@/domain/production/offers";
import { factorySheet, sheetStatusText } from "@/domain/queries/production";
import { warehouseFeed } from "@/domain/queries/ops";
import { addUnits, loc, makePdf, makeUser, makeVariant, reqStatus, rid, inDays, withSetting } from "../helpers/fixtures";
import { supplierFollowUp, supplierFollowUpSweep } from "@/domain/production/supplier-follow-up";
import { cairoToday } from "@/domain/contracts/dates";

let sales: Actor, manager: Actor, manager2: Actor, otherBranchManager: Actor, factory: Actor, wh: Actor;
const phone = "01112345678";

beforeAll(async () => {
  sales = await makeUser("SALES", "MAD");
  manager = await makeUser("BRANCH_MANAGER", "MAD");
  manager2 = await makeUser("BRANCH_MANAGER", "HLW");
  otherBranchManager = await makeUser("BRANCH_MANAGER", "AIN");
  factory = await makeUser("FACTORY_MANAGER");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
});

async function shortContract(by: Actor = sales, pieces: [string, number][] = [["سرير", 1], ["كومود", 2]], inStock: Record<string, number> = { "سرير": 1 }, category?: string) {
  const v = await makeVariant(pieces, category);
  for (const [name, n] of Object.entries(inStock)) await addUnits(v.skus[name]!.id, "WH1", n);
  const res = await createContractRequest(by, { promisedDeliveryDate: inDays(30),
    requestId: rid(), contractNumber: `S-${Date.now()}-${Math.floor(Math.random() * 1e4)}`, customerName: "عميل", customerPhone: phone,
    lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
  });
  const rs = await reqStatus(res.contractId);
  return { ...v, res, rs };
}

async function contractRequest(mgr: Actor, c: Awaited<ReturnType<typeof shortContract>>, name = "كومود", qty?: number) {
  const r = c.rs.find((x) => x.pieceSkuId === c.skus[name]!.id)!;
  const pdf = await makePdf(mgr.id);
  return createProductionRequest(mgr, {
    requestId: rid(),
    purpose: "CONTRACT",
    contractId: c.res.contractId,
    variantId: c.variant.id,
    attachmentId: pdf.id,
    lines: [{ pieceSkuId: c.skus[name]!.id, qty: qty ?? r.qtyShort, requirementId: r.requirementId }],
  });
}

describe("R4 production request creation", () => {
  it("requests only the missing pieces; over-requesting is rejected", async () => {
    const c = await shortContract();
    const r = c.rs.find((x) => x.pieceSkuId === c.skus["كومود"]!.id)!;
    expect(r.qtyShort).toBe(2);
    await expect(contractRequest(manager, c, "كومود", 3)).rejects.toThrow(/2 بس/);
    const bed = c.rs.find((x) => x.pieceSkuId === c.skus["سرير"]!.id)!;
    expect(bed.qtyShort).toBe(0);
    await expect(contractRequest(manager, c, "سرير", 1)).rejects.toThrow(/مش ناقصة/);
    const pr = await contractRequest(manager, c);
    const after = await reqStatus(c.res.contractId);
    expect(after.find((x) => x.pieceSkuId === c.skus["كومود"]!.id)).toMatchObject({ qtyInProduction: 2, qtyShort: 0 });
    expect(await prisma.notification.count({ where: { userId: factory.id, type: "production.new" } })).toBeGreaterThan(0);
    const att = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { attachment: true } });
    expect(att.attachment!.linked).toBe(true);
  });

  it("PDF is required for CONTRACT and optional for DISPLAY/STOCK", async () => {
    const c = await shortContract();
    const r = c.rs.find((x) => x.pieceSkuId === c.skus["كومود"]!.id)!;
    await expect(
      createProductionRequest(manager, {
        requestId: rid(), purpose: "CONTRACT", contractId: c.res.contractId, variantId: c.variant.id,
        lines: [{ pieceSkuId: c.skus["كومود"]!.id, qty: 1, requirementId: r.requirementId }],
      }),
    ).rejects.toThrow();
    const d = await createProductionRequest(manager, {
      requestId: rid(), purpose: "DISPLAY", variantId: c.variant.id,
      lines: [{ pieceSkuId: c.skus["سرير"]!.id, qty: 1 }],
    });
    const dpr = await prisma.productionRequest.findUniqueOrThrow({ where: { id: d.id } });
    expect(dpr.destinationLocationId).toBe(manager.locationId);
    const wh1 = await loc("WH1");
    const s = await createProductionRequest(manager, {
      requestId: rid(), purpose: "STOCK", variantId: c.variant.id, destinationLocationId: wh1.id,
      lines: [{ pieceSkuId: c.skus["سرير"]!.id, qty: 2 }],
    });
    expect(s.code).toMatch(/^PRQ-/);
  });

  it("only the branch manager of the contract's branch can create", async () => {
    const c = await shortContract();
    await expect(contractRequest(sales, c)).rejects.toThrow();
    await expect(contractRequest(otherBranchManager, c)).rejects.toThrow(/فرعك/);
    await expect(contractRequest(factory, c)).rejects.toThrow();
  });
});

describe("R6 production state machine", () => {
  it("factory advances NEW → IN_PROGRESS → READY; invalid jumps are refused", async () => {
    const c = await shortContract();
    const pr = await contractRequest(manager, c);
    await expect(advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" })).rejects.toThrow();
    await expect(advanceProduction(manager, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) })).rejects.toThrow();
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
    await setFactoryInfo(factory, { requestId: rid(), productionRequestId: pr.id, expectedReadyDate: "2027-01-10", factoryNote: "الخشب وصل" });
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    const p = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(p.status).toBe("READY");
    expect(p.factoryNote).toBe("الخشب وصل");
    expect(await prisma.notification.count({ where: { userId: sales.id, type: "production.update" } })).toBeGreaterThan(0);
  });

  it("cancel rules: BM only while NEW, factory while NEW or IN_PROGRESS; requirement returns to short", async () => {
    const c = await shortContract();
    const pr = await contractRequest(manager, c);
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
    await expect(cancelProduction(manager, { requestId: rid(), productionRequestId: pr.id, reason: "مش محتاجينه" })).rejects.toThrow(/جديد/);
    await cancelProduction(factory, { requestId: rid(), productionRequestId: pr.id, reason: "الخامة مش متوفرة" });
    const rs = await reqStatus(c.res.contractId);
    expect(rs.find((x) => x.pieceSkuId === c.skus["كومود"]!.id)!.qtyShort).toBe(2);
    const c2 = await shortContract();
    const pr2 = await contractRequest(manager, c2);
    await expect(cancelProduction(manager, { requestId: rid(), productionRequestId: pr2.id, reason: "x" })).rejects.toThrow();
    await cancelProduction(manager, { requestId: rid(), productionRequestId: pr2.id, reason: "العميل غيّر رأيه" });
  });
});

describe("R7 production receipt", () => {
  it("receipt reserves the new units for the SAME contract; partial receipt keeps READY", async () => {
    const c = await shortContract();
    const pr = await contractRequest(manager, c);
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: pr.id } });
    const wh1 = await loc("WH1");
    const r1 = await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    expect(r1.complete).toBe(false);
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe("READY");
    const r2 = await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    expect(r2.complete).toBe(true);
    const units = await prisma.stockUnit.findMany({ where: { productionRequestId: pr.id }, include: { allocations: { include: { reservation: true } } } });
    expect(units).toHaveLength(2);
    for (const u of units) {
      expect(u.commitment).toBe("RESERVED");
      expect(u.allocations[0]!.reservation.contractId).toBe(c.res.contractId);
      expect(u.allocations[0]!.reservation.source).toBe("PRODUCTION_RECEIPT");
    }
    const rs = await reqStatus(c.res.contractId);
    expect(rs.find((x) => x.pieceSkuId === c.skus["كومود"]!.id)).toMatchObject({ qtyReserved: 2, qtyInProduction: 0, qtyShort: 0 });
    expect(await prisma.labelQueue.count({ where: { unitId: { in: units.map((u) => u.id) } } })).toBe(2);
    await expect(
      receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] }),
    ).rejects.toThrow();
  });

  it("DISPLAY creates a draft transfer to the branch; STOCK stays free", async () => {
    const v = await makeVariant([["فوتيه", 2]]);
    const wh1 = await loc("WH1");
    const d = await createProductionRequest(manager, { requestId: rid(), purpose: "DISPLAY", variantId: v.variant.id, lines: [{ pieceSkuId: v.skus["فوتيه"]!.id, qty: 2 }] });
    const s = await createProductionRequest(manager, { requestId: rid(), purpose: "STOCK", variantId: v.variant.id, destinationLocationId: wh1.id, lines: [{ pieceSkuId: v.skus["فوتيه"]!.id, qty: 1 }] });
    for (const id of [d.id, s.id]) {
      await advanceProduction(factory, { requestId: rid(), productionRequestId: id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
      await advanceProduction(factory, { requestId: rid(), productionRequestId: id, to: "READY" });
    }
    const dl = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: d.id } });
    const rd = await receiveProduction(wh, { requestId: rid(), productionRequestId: d.id, warehouseId: wh1.id, lines: [{ lineId: dl.id, qty: 2 }] });
    const t = await prisma.transfer.findUniqueOrThrow({ where: { id: rd.transferId! }, include: { items: true } });
    expect(t.status).toBe("DRAFT");
    expect(t.reason).toBe("DISPLAY");
    expect(t.toLocationId).toBe(manager.locationId);
    expect(t.items).toHaveLength(2);
    const sl = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: s.id } });
    const rs = await receiveProduction(wh, { requestId: rid(), productionRequestId: s.id, warehouseId: wh1.id, lines: [{ lineId: sl.id, qty: 1 }] });
    const u = await prisma.stockUnit.findUniqueOrThrow({ where: { id: rs.units[0]!.id } });
    expect(u.commitment).toBe("FREE");
    expect(u.status).toBe("IN_STOCK");
  });
});

describe("R8 freed-stock offer", () => {
  it("a freed unit is offered to the manager of a NEW contract request; accepting assigns it and reduces the request", async () => {
    const v = await makeVariant([["كومود", 1]]);
    const [unitId] = await addUnits(v.skus["كومود"]!.id, "WH1", 1);
    // Contract A (branch MAD) takes the only unit.
    const a = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `FA-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    // Contract B (branch MAD) is short → production request NEW.
    const b = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `FB-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const rsB = await reqStatus(b.contractId);
    const pdf = await makePdf(manager.id);
    const pr = await createProductionRequest(manager, {
      requestId: rid(), purpose: "CONTRACT", contractId: b.contractId, variantId: v.variant.id, attachmentId: pdf.id,
      lines: [{ pieceSkuId: v.skus["كومود"]!.id, qty: 1, requirementId: rsB[0]!.requirementId }],
    });
    // A's hold is cancelled → unit is free → offer goes to MAD's branch manager.
    await cancelReservation(sales, { requestId: rid(), reservationId: a.reservationId! });
    const offer = await prisma.scheduledOffer.findFirstOrThrow({ where: { unitId, managerId: manager.id, status: "OPEN" } });
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: manager.id, type: "freed.offer" }, orderBy: { createdAt: "desc" } });
    expect(note.titleAr).toContain("تسكّنها على العقد بدل التصنيع");
    const res = await acceptFreedOffer(manager, { requestId: rid(), offerId: offer.id });
    expect(res.requestCancelled).toBe(true);
    const u = await prisma.stockUnit.findUniqueOrThrow({ where: { id: unitId } });
    expect(u.commitment).toBe("RESERVED");
    const p = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(p.status).toBe("CANCELLED");
    const rs = await reqStatus(b.contractId);
    expect(rs[0]).toMatchObject({ qtyReserved: 1, qtyShort: 0, qtyInProduction: 0 });
    expect(await prisma.notification.count({ where: { userId: factory.id, type: "production.cancelled" } })).toBeGreaterThan(0);
  });

  it("race between two managers: first wins, second gets 'اتسكّنت على عقد تاني'", async () => {
    const v = await makeVariant([["تسريحة", 1]]);
    const [unitId] = await addUnits(v.skus["تسريحة"]!.id, "WH1", 1);
    const salesH = await makeUser("SALES", "HLW");
    const holder = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `RH-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const mk = async (s: Actor, m: Actor, tag: string) => {
      const c = await createContractRequest(s, { promisedDeliveryDate: inDays(30),
        requestId: rid(), contractNumber: `${tag}-${Date.now()}`, customerName: "عميل", customerPhone: phone,
        lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
      });
      const rs = await reqStatus(c.contractId);
      const pdf = await makePdf(m.id);
      await createProductionRequest(m, {
        requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: v.variant.id, attachmentId: pdf.id,
        lines: [{ pieceSkuId: v.skus["تسريحة"]!.id, qty: 1, requirementId: rs[0]!.requirementId }],
      });
    };
    await mk(sales, manager, "R1");
    await mk(salesH, manager2, "R2");
    await decideReservation(manager, { requestId: rid(), reservationId: holder.reservationId!, approve: false, reason: "العميل اتراجع" });
    const o1 = await prisma.scheduledOffer.findFirstOrThrow({ where: { unitId, managerId: manager.id, status: "OPEN" } });
    const o2 = await prisma.scheduledOffer.findFirstOrThrow({ where: { unitId, managerId: manager2.id, status: "OPEN" } });
    const results = await Promise.allSettled([
      acceptFreedOffer(manager, { requestId: rid(), offerId: o1.id }),
      acceptFreedOffer(manager2, { requestId: rid(), offerId: o2.id }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(String(bad[0]!.reason.message)).toContain("اتسكّنت على عقد تاني");
    expect(await prisma.allocation.count({ where: { unitId, isActive: true } })).toBe(1);
  });

  it("no offer once the request is IN_PROGRESS", async () => {
    const v = await makeVariant([["شوفونيرة", 1]]);
    const [unitId] = await addUnits(v.skus["شوفونيرة"]!.id, "WH1", 1);
    const holder = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `IP-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const c = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `IQ-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const rs = await reqStatus(c.contractId);
    const pdf = await makePdf(manager.id);
    const pr = await createProductionRequest(manager, {
      requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: v.variant.id, attachmentId: pdf.id,
      lines: [{ pieceSkuId: v.skus["شوفونيرة"]!.id, qty: 1, requirementId: rs[0]!.requirementId }],
    });
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
    await cancelReservation(sales, { requestId: rid(), reservationId: holder.reservationId! });
    expect(await prisma.scheduledOffer.count({ where: { unitId, status: "OPEN" } })).toBe(0);
  });
});

describe("R10 contract cancel converts in-progress requests to STOCK", () => {
  it("NEW → cancelled, IN_PROGRESS → STOCK with contract link cleared", async () => {
    const c = await shortContract(sales, [["سرير", 1], ["كومود", 2]], {});
    const pNew = await contractRequest(manager, c, "سرير");
    const pRun = await contractRequest(manager, c, "كومود");
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pRun.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
    await cancelContract(manager, { requestId: rid(), contractId: c.res.contractId, reason: "العميل لغى" });
    const a = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pNew.id } });
    const b = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pRun.id }, include: { lines: true } });
    expect(a.status).toBe("CANCELLED");
    expect(b.status).toBe("IN_PROGRESS");
    expect(b.purpose).toBe("STOCK");
    expect(b.contractId).toBeNull();
    expect(b.originalContractId).toBe(c.res.contractId);
    expect(b.lines.every((l) => l.requirementId === null)).toBe(true);
    expect(await prisma.notification.count({ where: { userId: factory.id, type: "production.contract_cancelled" } })).toBeGreaterThan(0);
  });
});

describe("DECISIONS 102 factory sheet: supplier per request (انتريهات وركنات only)", () => {
  const sofa = () => shortContract(sales, [["كنبة 3", 1], ["فوتيه", 2]], { "كنبة 3": 1 }, "انتريهات");

  it("factory picks a supplier from the list, clears it; others and unknown names are refused; audited", async () => {
    const c = await sofa();
    const pr = await contractRequest(manager, c, "فوتيه");
    await expect(setProductionSupplier(manager, { requestId: rid(), productionRequestId: pr.id, supplier: "عهد" })).rejects.toThrow();
    await expect(setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "مش موجود" })).rejects.toThrow(/مش في القايمة/);
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "عهد" });
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).supplier).toBe("عهد");
    const sheet = await factorySheet(factory);
    const row = sheet.find((r) => r.id === pr.id)!;
    expect(row).toMatchObject({ supplier: "عهد", supplierOn: true, status: "NEW", contractNumber: expect.any(String), pieces: "فوتيه 2" });
    expect(row.deliveryDate).toBe(inDays(30));
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "" });
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).supplier).toBeNull();
    expect(await prisma.auditLog.count({ where: { entityId: pr.id, action: "production.supplier" } })).toBe(2);
  });

  it("wood requests are in the sheet but take no supplier", async () => {
    const c = await shortContract();
    const pr = await contractRequest(manager, c);
    expect((await factorySheet(factory)).find((r) => r.id === pr.id)).toMatchObject({ supplierOn: false, pieces: "كومود 2" });
    await expect(setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "عهد" })).rejects.toThrow(/للانتريهات والركنات بس/);
  });

  it("a name later removed from the list stays on the request; cancelled requests are closed", async () => {
    const c = await sofa();
    const pr = await contractRequest(manager, c, "فوتيه");
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "ايوب" });
    await prisma.appSetting.upsert({ where: { key: "suppliers" }, create: { key: "suppliers", value: ["المصنع"] }, update: { value: ["المصنع"] } });
    try {
      // Saving the same (now unlisted) name again is a no-op, not an error.
      await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "ايوب" });
      await expect(setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "عهد" })).rejects.toThrow(/مش في القايمة/);
    } finally {
      await prisma.appSetting.update({ where: { key: "suppliers" }, data: { value: ["المصنع", "ايوب", "عهد"] } });
    }
    await cancelProduction(factory, { requestId: rid(), productionRequestId: pr.id, reason: "الخامة مش متوفرة" });
    await expect(setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "المصنع" })).rejects.toThrow(/ملغي/);
    expect((await factorySheet(factory)).find((r) => r.id === pr.id)?.status).toBe("CANCELLED");
  });
});

describe("DECISIONS 103 upholstery: one button orders from the supplier, the receipt moves the status", () => {
  const sofa = () => shortContract(sales, [["كنبة 3", 1], ["فوتيه", 2]], { "كنبة 3": 1 }, "انتريهات");

  it("needs a supplier; records the day, IN_PROGRESS with a default expected day; no manual step after", async () => {
    const c = await sofa();
    const pr = await contractRequest(manager, c, "فوتيه");
    await expect(orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr.id })).rejects.toThrow(/اختار المورد/);
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "عهد" });
    await expect(orderFromSupplier(manager, { requestId: rid(), productionRequestId: pr.id })).rejects.toThrow();
    const res = await orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr.id });
    const p = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(p.status).toBe("IN_PROGRESS");
    expect(p.supplierOrderedAt).not.toBeNull();
    expect(res.expectedReadyDate).toBe(inDays(0)); // leadDaysUph is 0 in the test settings
    await expect(orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr.id })).rejects.toThrow(/خلاص/);
    await expect(advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS" })).rejects.toThrow(/خلاص/);
    const row = (await factorySheet(factory)).find((r) => r.id === pr.id)!;
    expect(row).toMatchObject({ status: "IN_PROGRESS", statusText: "عند المورد", orderedDay: inDays(0) });
    const contract = await prisma.contract.findUniqueOrThrow({ where: { id: c.res.contractId } });
    expect(row.createdDay).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(contract.createdAt));
    expect(await prisma.auditLog.count({ where: { entityId: pr.id, action: "production.supplier_order" } })).toBe(1);
  });

  it("DECISIONS 110: the warehouse receives only after «المورد بعته»; the rest of a partial shipment goes back to the supplier", async () => {
    const c = await sofa();
    const pr = await contractRequest(manager, c, "فوتيه");
    const wh1 = await loc("WH1");
    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: pr.id } });
    await expect(receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] })).rejects.toThrow(/مش جاهز/);
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "ايوب" });
    await orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr.id });
    // Ordered but still at the supplier: the warehouse can't record it yet.
    await expect(receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] })).rejects.toThrow(/المورد بعته/);
    await expect(advanceProduction(manager, { requestId: rid(), productionRequestId: pr.id, to: "READY" })).rejects.toThrow();
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    expect((await factorySheet(factory)).find((r) => r.id === pr.id)?.statusText).toBe("المورد بعته — في الطريق للمخزن");
    expect(await prisma.notification.count({ where: { type: "production.ready", link: `/production/${pr.id}`, user: { role: "WAREHOUSE_MANAGER" } } })).toBeGreaterThan(0);
    await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    // Only one of two arrived: the other is still at the supplier until «المورد بعته» again.
    const half = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(half).toMatchObject({ status: "IN_PROGRESS", readyAt: null, reworkCount: 0 });
    await expect(receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] })).rejects.toThrow(/المورد بعته/);
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe("RECEIVED");
    const rs = await reqStatus(c.res.contractId);
    expect(rs.find((x) => x.pieceSkuId === c.skus["فوتيه"]!.id)!.qtyShort).toBe(0);
    expect((await factorySheet(factory)).find((r) => r.id === pr.id)?.statusText).toBe("اتسلّم في المخزن");
  });

  it("wood is not ordered from a supplier; a showroom display reads where it is", async () => {
    const c = await shortContract();
    const pr = await contractRequest(manager, c);
    await expect(orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr.id })).rejects.toThrow(/للانتريهات والركنات بس/);
    expect(sheetStatusText("RECEIVED", "DISPLAY", { status: "DISPATCHED", toLocation: { nameAr: "فرع حلوان" } })).toBe("في الطريق لـ فرع حلوان");
    expect(sheetStatusText("RECEIVED", "DISPLAY", { status: "RECEIVED", toLocation: { nameAr: "فرع حلوان" } })).toBe("اتسلّم في فرع حلوان");
    expect(sheetStatusText("RECEIVED", "CONTRACT")).toBe("اتسلّم في المخزن");
  });
});

describe("DECISIONS 104/110 upholstery: ordered, then «المورد بعته»; the warehouse sees what each supplier is making", () => {
  it("the upholstery manager can't start by hand or send before ordering; the warehouse lists it under its supplier, sent first", async () => {
    const c = await shortContract(sales, [["كنبة 3", 1], ["فوتيه", 2]], { "كنبة 3": 1 }, "انتريهات");
    const pr = await contractRequest(manager, c, "فوتيه");
    await expect(advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(3) })).rejects.toThrow(/اتطلب من المورد/);
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "ايوب" });
    await expect(advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" })).rejects.toThrow(/اتطلب من المورد/);
    await orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr.id });
    const c2 = await shortContract(sales, [["كنبة 3", 1], ["فوتيه", 2]], { "كنبة 3": 1 }, "انتريهات");
    const pr2 = await contractRequest(manager, c2, "فوتيه");
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr2.id, supplier: "عهد" });
    await orderFromSupplier(factory, { requestId: rid(), productionRequestId: pr2.id });
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr2.id, to: "READY" });
    const feed = await warehouseFeed();
    expect(feed.fromSuppliers.find((r) => r.id === pr.id)?.supplier).toBe("ايوب");
    const ids = feed.fromSuppliers.map((r) => r.id);
    expect(ids.indexOf(pr2.id)).toBeLessThan(ids.indexOf(pr.id)); // what the supplier sent comes first
    expect(feed.ready.some((r) => r.id === pr.id || r.id === pr2.id)).toBe(false);
  });
});

describe("DECISIONS 111 upholstery: follow up with the supplier N days before the customer's day", () => {
  const sofa = () => shortContract(sales, [["كنبة 3", 1], ["فوتيه", 2]], { "كنبة 3": 1 }, "انتريهات");
  const setDay = (contractId: string, day: string) => prisma.contract.update({ where: { id: contractId }, data: { promisedDeliveryDate: new Date(`${day}T00:00:00Z`) } });

  it("lists what is still at the supplier within 3 days (or late), what is left to come, for the upholstery managers only", async () => {
    const uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
    const wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
    const near = await sofa();
    const prNear = await contractRequest(manager, near, "فوتيه");
    await setDay(near.res.contractId, inDays(2));
    const far = await sofa();
    const prFar = await contractRequest(manager, far, "فوتيه");
    await setDay(far.res.contractId, inDays(10));

    const mine = async (a: Actor) => (await supplierFollowUp(a)).rows.filter((r) => [prNear.id, prFar.id].includes(r.id));
    const [row] = await mine(uph);
    expect(row).toMatchObject({ id: prNear.id, daysLeft: 2, due: inDays(2), orderedDay: null, pieces: "فوتيه × 2", supplier: null });
    expect(await mine(uph)).toHaveLength(1);
    expect(await mine(wood)).toHaveLength(0);
    expect(await mine(factory)).toHaveLength(1);

    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: prNear.id, supplier: "عهد" });
    await orderFromSupplier(factory, { requestId: rid(), productionRequestId: prNear.id });
    const wh1 = await loc("WH1");
    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: prNear.id } });
    await advanceProduction(factory, { requestId: rid(), productionRequestId: prNear.id, to: "READY" });
    expect((await mine(uph))[0]).toMatchObject({ sent: true, pieces: "فوتيه × 2" });
    await receiveProduction(wh, { requestId: rid(), productionRequestId: prNear.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    await setDay(near.res.contractId, inDays(-1));
    expect((await mine(uph))[0]).toMatchObject({ supplier: "عهد", orderedDay: inDays(0), pieces: "فوتيه × 1", daysLeft: -1, sent: false });

    await advanceProduction(factory, { requestId: rid(), productionRequestId: prNear.id, to: "READY" });
    await receiveProduction(wh, { requestId: rid(), productionRequestId: prNear.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    expect(await mine(uph)).toHaveLength(0);
    await withSetting("supplierFollowUpDays", 0, async () => expect((await supplierFollowUp(uph)).days).toBe(0));
  });

  it("reminds the upholstery managers once a Cairo day, from 9 in the morning", async () => {
    const uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
    const wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
    const c = await sofa();
    await contractRequest(manager, c, "فوتيه");
    await setDay(c.res.contractId, inDays(1));
    const today = cairoToday();
    const notes = (u: Actor) => prisma.notification.findMany({ where: { userId: u.id, type: "production.supplier_follow_up" } });

    await supplierFollowUpSweep(new Date(`${today}T04:00:00Z`)); // 6 or 7 in Cairo
    expect(await notes(uph)).toHaveLength(0);
    await supplierFollowUpSweep(new Date(`${today}T10:00:00Z`));
    const [n] = await notes(uph);
    expect(n!.titleAr).toMatch(/لازم يوصل من الموردين خلال 3 أيام/);
    expect(n!.bodyAr).toMatch(/ما اتطلبوش من المورد/);
    expect(n!.link).toBe("/factory#supplier-follow-up");
    await supplierFollowUpSweep(new Date(`${today}T11:00:00Z`));
    expect(await notes(uph)).toHaveLength(1);
    expect(await notes(wood)).toHaveLength(0);
  });
});

describe("DECISIONS 112 upholstery manager moves the customer's date after the supplier, with a reason", () => {
  it("moves the contract's date, tells the branch manager and sales, and the contract page lists it", async () => {
    const uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
    const wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
    const c = await shortContract(sales, [["كنبة 3", 1], ["فوتيه", 2]], { "كنبة 3": 1 }, "انتريهات");
    const pr = await contractRequest(manager, c, "فوتيه");
    await setProductionSupplier(factory, { requestId: rid(), productionRequestId: pr.id, supplier: "ايوب" });
    const move = (a: Actor, date: string, reason = "المورد مستني القماش") => changeDateFromSupplier(a, { requestId: rid(), productionRequestId: pr.id, date, reason });

    await expect(move(manager, inDays(5))).rejects.toThrow();
    await expect(move(wood, inDays(5))).rejects.toThrow();
    await expect(move(uph, inDays(-1))).rejects.toThrow(/النهارده أو بعد كده/);
    await expect(move(uph, inDays(5), "x")).rejects.toThrow();
    await move(uph, inDays(35));

    const contract = await prisma.contract.findUniqueOrThrow({ where: { id: c.res.contractId } });
    expect(contract.promisedDeliveryDate!.toISOString().slice(0, 10)).toBe(inDays(35));
    const told = await prisma.notification.findMany({ where: { type: "contract.promised_date", link: `/contracts/${c.res.contractId}` } });
    expect(told.map((n) => n.userId).sort()).toEqual(expect.arrayContaining([manager.id, sales.id]));
    expect(told.some((n) => n.userId === uph.id)).toBe(false);
    expect(told[0]!.titleAr).toMatch(/كلّم العميل/);
    expect(told[0]!.bodyAr).toMatch(/بعد ما تابع مع ايوب: المورد مستني القماش/);

    const [last] = await promisedDateChanges(c.res.contractId);
    expect(last).toMatchObject({ before: inDays(30), after: inDays(35), reason: "المورد مستني القماش", fromSupplier: true, supplier: "ايوب" });
    // The branch manager's own edit still works and is listed too.
    await updatePromisedDate(manager, { requestId: rid(), contractId: c.res.contractId, date: inDays(36), reason: "العميل طلب يأخر" });
    const all = await promisedDateChanges(c.res.contractId);
    expect(all[0]).toMatchObject({ after: inDays(36), fromSupplier: false });
    expect(all).toHaveLength(2);
  });
});
