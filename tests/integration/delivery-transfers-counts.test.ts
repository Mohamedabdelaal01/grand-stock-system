import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, decideReservation } from "@/domain/contracts/service";
import { checkDeliveryScan, deliverContract } from "@/domain/contracts/delivery";
import { acceptTransfer, createTransfer, dispatchTransfer, editTransferItems, finishTransferReceive, receiveTransferScan } from "@/domain/transfers/service";
import { approveCount, createCountSession, scanCount, submitCount, undoCountEntry } from "@/domain/counts/service";
import { changeCondition } from "@/domain/stock/service";
import { addUnits, loc, makeUser, makeVariant, reqStatus, rid, unitStates, inDays, withSetting } from "../helpers/fixtures";

let sales: Actor, manager: Actor, otherManager: Actor, wh: Actor, counter: Actor, ceo: Actor;
const phone = "01212345678";

beforeAll(async () => {
  sales = await makeUser("SALES", "ALX");
  manager = await makeUser("BRANCH_MANAGER", "ALX");
  otherManager = await makeUser("BRANCH_MANAGER", "FSL");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  counter = await makeUser("COUNTER", "WH1");
  ceo = await makeUser("CEO");
});

async function approvedContract(qty = 2) {
  const v = await makeVariant([["كرسي", 1]]);
  const ids = await addUnits(v.skus["كرسي"]!.id, "WH1", qty);
  const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
    requestId: rid(), contractNumber: `DL-${Date.now()}-${Math.floor(Math.random() * 1e4)}`, customerName: "عميل", customerPhone: phone,
    lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["كرسي"]!.id, qty }],
  });
  return { v, ids, res };
}

describe("R9 delivery (follow-up 03 D3: whole contract)", () => {
  it("refuses before approval and other contracts' units; scanning is only a check; all units go at once", async () => {
    const { ids, res } = await approvedContract(2);
    const units = await unitStates(ids);
    await expect(checkDeliveryScan(wh, { contractId: res.contractId, scan: units[0]!.serial })).rejects.toThrow(/موافقة/);
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: true });
    const other = await approvedContract(1);
    const otherUnit = (await unitStates(other.ids))[0]!;
    await expect(checkDeliveryScan(wh, { contractId: res.contractId, scan: otherUnit.serial })).rejects.toThrow(/مش متسكّنة على العقد ده/);
    await expect(checkDeliveryScan(otherManager, { contractId: res.contractId, scan: units[0]!.serial })).rejects.toThrow();
    const c1 = await checkDeliveryScan(wh, { contractId: res.contractId, scan: units[0]!.qrToken });
    expect(c1).toMatchObject({ serial: units[0]!.serial, total: 2 });
    expect((await unitStates(ids)).every((u) => u.status === "IN_STOCK")).toBe(true);
    // One unit scanned is not enough: enforced in the service, not only the UI.
    await expect(deliverContract(wh, { requestId: rid(), contractId: res.contractId, unitIds: [units[0]!.id] })).rejects.toThrow(/لازم تمسح كل القطع/);
    await expect(deliverContract(wh, { requestId: rid(), contractId: res.contractId, unitIds: [units[0]!.id, units[1]!.id, otherUnit.id] })).rejects.toThrow();
    // Owner 2026-12-18: one piece ticked with the "اتمسح" button instead of a scan; the audit says which.
    const d = await deliverContract(wh, { requestId: rid(), contractId: res.contractId, unitIds: [units[1]!.id, units[0]!.id], byHand: [units[1]!.id] });
    expect(d).toMatchObject({ delivered: 2, required: 2, contractDelivered: true, partial: false });
    const c = await prisma.contract.findUniqueOrThrow({ where: { id: res.contractId } });
    expect(c.status).toBe("DELIVERED");
    const after = await unitStates(ids);
    expect(after.every((u) => u.status === "DELIVERED")).toBe(true);
    const rs = await reqStatus(res.contractId);
    expect(rs[0]).toMatchObject({ qtyDelivered: 2, qtyReserved: 0, qtyShort: 0 });
    const log = await prisma.auditLog.findMany({ where: { entityId: res.contractId, action: "delivery.contract" } });
    expect(log).toHaveLength(1);
    expect((log[0]!.after as { byHand: string[] }).byHand).toEqual([units[1]!.serial]);
  });

  it("a branch manager delivers only when every unit is in his own branch", async () => {
    const v = await makeVariant([["ترابيزة وسط", 1]]);
    const ids = await addUnits(v.skus["ترابيزة وسط"]!.id, "ALX", 1, "ON_DISPLAY");
    const res = await createContractRequest(manager, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `BD-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1, fromDisplay: true }],
    });
    expect(res.held).toBe(1);
    const u = (await unitStates(ids))[0]!;
    await expect(checkDeliveryScan(wh, { contractId: res.contractId, scan: u.serial })).rejects.toThrow(/مدير الفرع/);
    const d = await deliverContract(manager, { requestId: rid(), contractId: res.contractId, unitIds: [u.id] });
    expect(d.contractDelivered).toBe(true);
  });
});

describe("R11 transfers", () => {
  it("dispatch → in transit; receive by scan; DISPLAY lands ON_DISPLAY; reserved units keep their allocation", async () => {
    const { ids, res } = await approvedContract(2);
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: true });
    const units = await unitStates(ids);
    const [wh1, alx] = [await loc("WH1"), await loc("ALX")];
    const t = await createTransfer(wh, { requestId: rid(), fromLocationId: wh1.id, toLocationId: alx.id, reason: "DELIVERY", scans: [units[0]!.serial] });
    await editTransferItems(wh, { requestId: rid(), transferId: t.id, scan: units[1]!.serial });
    await editTransferItems(wh, { requestId: rid(), transferId: t.id, removeUnitId: units[1]!.id });
    await editTransferItems(wh, { requestId: rid(), transferId: t.id, scan: units[1]!.serial });
    await expect(createTransfer(sales, { requestId: rid(), fromLocationId: wh1.id, toLocationId: alx.id, reason: "DELIVERY" })).rejects.toThrow();
    await dispatchTransfer(wh, { requestId: rid(), transferId: t.id });
    let us = await unitStates(ids);
    expect(us.every((u) => u.status === "IN_TRANSIT" && u.commitment === "RESERVED")).toBe(true);
    await expect(receiveTransferScan(otherManager, { requestId: rid(), transferId: t.id, scan: units[0]!.serial })).rejects.toThrow();
    const r1 = await receiveTransferScan(manager, { requestId: rid(), transferId: t.id, scan: units[0]!.serial });
    expect(r1).toMatchObject({ received: 1, total: 2 });
    const fin = await finishTransferReceive(manager, { requestId: rid(), transferId: t.id });
    expect(fin.missing).toBe(1);
    us = await unitStates(ids);
    expect(us.find((u) => u.id === units[0]!.id)).toMatchObject({ status: "IN_STOCK", locationId: alx.id, commitment: "RESERVED" });
    expect(await prisma.allocation.count({ where: { unitId: { in: ids }, isActive: true } })).toBe(2);
    expect((await prisma.transferItem.findFirstOrThrow({ where: { transferId: t.id, unitId: units[1]!.id, removed: false } })).missing).toBe(true);
    // D3: the other unit is still in transit, so the contract can't be delivered yet.
    await expect(deliverContract(manager, { requestId: rid(), contractId: res.contractId, unitIds: [units[0]!.id] })).rejects.toThrow(/في الطريق/);

    const v = await makeVariant([["فوتيه", 1]]);
    const [dispId] = await addUnits(v.skus["فوتيه"]!.id, "WH1", 1);
    const du = (await unitStates([dispId!]))[0]!;
    const t2 = await createTransfer(wh, { requestId: rid(), fromLocationId: wh1.id, toLocationId: alx.id, reason: "DISPLAY", scans: [du.serial] });
    // Owner 2026-12-16: every move between showrooms and the warehouse waits for the CEO.
    expect(t2.needsAcceptance).toBe(true);
    await expect(dispatchTransfer(wh, { requestId: rid(), transferId: t2.id })).rejects.toThrow(/مدير الشركة/);
    await expect(acceptTransfer(manager, { requestId: rid(), transferId: t2.id })).rejects.toThrow();
    await acceptTransfer(await makeUser("CEO"), { requestId: rid(), transferId: t2.id });
    await dispatchTransfer(wh, { requestId: rid(), transferId: t2.id });
    const r2 = await receiveTransferScan(manager, { requestId: rid(), transferId: t2.id, scan: du.serial });
    expect(r2.finished).toBe(true);
    expect((await unitStates([dispId!]))[0]!.status).toBe("ON_DISPLAY");
  });
});

describe("R12 counts", () => {
  it("blind count → variances → threshold decides who approves → movements adjust stock", async () => {
    const v = await makeVariant([["مكتب", 1]]);
    const ownCat = await prisma.category.create({ data: { nameAr: `فئة جرد ${Date.now()}` } });
    await prisma.productModel.update({ where: { id: v.model.id }, data: { categoryId: ownCat.id } });
    const cat = { categoryId: ownCat.id };
    const ids = await addUnits(v.skus["مكتب"]!.id, "WH1", 6);
    const units = await unitStates(ids);
    const wh1 = await loc("WH1");
    // Reserve one unit for a contract to check that LOST releases it.
    const res = await createContractRequest(manager, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `CN-${Date.now()}`, customerName: "عميل", customerPhone: phone,
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const reservedUnitId = (await prisma.allocation.findFirstOrThrow({ where: { reservationId: res.reservationId!, isActive: true } })).unitId;
    // Scanned counts need the labels switch on (DECISIONS 105; off by default).
    const s = await withSetting("labelsEnabled", true, () => createCountSession(wh, { requestId: rid(), locationId: wh1.id, categoryId: cat.categoryId, assignedTo: counter.id }));
    const otherCounter = await makeUser("COUNTER", "WH1");
    await expect(scanCount(otherCounter, { requestId: rid(), sessionId: s.id, scan: units[0]!.serial })).rejects.toThrow(/متعيّنة/);
    // Count only 1 of the 6 test units → many MISSING; also an unknown label.
    const scannedIds = units.filter((u) => u.id !== reservedUnitId).slice(0, 1);
    for (const u of scannedIds) await scanCount(counter, { requestId: rid(), sessionId: s.id, scan: u.serial });
    await expect(scanCount(counter, { requestId: rid(), sessionId: s.id, scan: scannedIds[0]!.serial })).rejects.toThrow(/قبل كده/);
    const bad = await scanCount(counter, { requestId: rid(), sessionId: s.id, scan: "U-999999" });
    expect(bad.known).toBe(false);
    await undoCountEntry(counter, { requestId: rid(), entryId: bad.entryId });
    const sub = await submitCount(counter, { requestId: rid(), sessionId: s.id });
    expect(sub.variances).toBeGreaterThan(3);
    await expect(approveCount(wh, { requestId: rid(), sessionId: s.id })).rejects.toThrow(/مدير الشركة/);
    const ap = await approveCount(ceo, { requestId: rid(), sessionId: s.id });
    expect(ap.adjusted).toBe(sub.variances);
    const lost = await prisma.stockUnit.count({ where: { id: { in: ids }, status: "LOST" } });
    expect(lost).toBe(5);
    const mv = await prisma.stockMovement.count({ where: { unitId: { in: ids }, type: "COUNT_ADJUST_LOST" } });
    expect(mv).toBe(5);
    // The reserved unit was lost → allocation released → contract short again, manager notified.
    expect(await prisma.allocation.count({ where: { unitId: reservedUnitId, isActive: true } })).toBe(0);
    const rs = await reqStatus(res.contractId);
    expect(rs[0]!.qtyShort).toBe(1);
    expect(await prisma.notification.count({ where: { userId: manager.id, type: "unit.lost" } })).toBeGreaterThan(0);
  });

  it("small variance is approved by the warehouse manager", async () => {
    const v = await makeVariant([["دولاب أطفال", 1]]);
    const wh1 = await loc("WH1");
    const ids = await addUnits(v.skus["دولاب أطفال"]!.id, "WH1", 2);
    const units = await unitStates(ids);
    const cat = await prisma.productModel.findUniqueOrThrow({ where: { id: v.model.id } });
    // scope to a fresh category so other tests' units don't count
    const newCat = await prisma.category.create({ data: { nameAr: `فئة ${Date.now()}` } });
    await prisma.productModel.update({ where: { id: cat.id }, data: { categoryId: newCat.id } });
    const s = await withSetting("labelsEnabled", true, () => createCountSession(wh, { requestId: rid(), locationId: wh1.id, categoryId: newCat.id }));
    await scanCount(wh, { requestId: rid(), sessionId: s.id, scan: units[0]!.serial });
    const sub = await submitCount(wh, { requestId: rid(), sessionId: s.id });
    expect(sub.variances).toBe(1);
    await approveCount(wh, { requestId: rid(), sessionId: s.id });
    expect((await unitStates([units[1]!.id]))[0]!.status).toBe("LOST");
  });

  it("the warehouse manager counts the warehouse only, never a showroom (owner 2026-12-19)", async () => {
    const alx = await loc("ALX");
    await expect(createCountSession(wh, { requestId: rid(), locationId: alx.id })).rejects.toThrow(/للمخزن بس/);
    expect(await prisma.countSession.count({ where: { locationId: alx.id, status: "OPEN" } })).toBe(0);
  });
});

describe("unit condition", () => {
  it("marking a reserved unit damaged releases it from the contract", async () => {
    const { ids, res } = await approvedContract(1);
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: true });
    await changeCondition(wh, { requestId: rid(), unitId: ids[0]!, action: "MARK_DAMAGED", note: "خبطة" });
    const u = (await unitStates(ids))[0]!;
    expect(u).toMatchObject({ status: "DAMAGED", commitment: "FREE" });
    expect((await reqStatus(res.contractId))[0]!.qtyShort).toBe(1);
    await changeCondition(wh, { requestId: rid(), unitId: ids[0]!, action: "REPAIRED" });
    expect((await unitStates(ids))[0]!.status).toBe("IN_STOCK");
    // Nothing goes on or off display by hand any more (owner 2026-12-19).
    await expect(changeCondition(wh, { requestId: rid(), unitId: ids[0]!, action: "DISPLAY_ON" as never })).rejects.toThrow(/مش موجودة/);
  });

  it("a repaired showroom piece goes back on display", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const [id] = await addUnits(v.skus["سرير"]!.id, "NSR", 1, "ON_DISPLAY");
    await changeCondition(wh, { requestId: rid(), unitId: id!, action: "MARK_DAMAGED", note: "خدش" });
    await changeCondition(wh, { requestId: rid(), unitId: id!, action: "REPAIRED" });
    expect((await unitStates([id!]))[0]!.status).toBe("ON_DISPLAY");
  });
});
