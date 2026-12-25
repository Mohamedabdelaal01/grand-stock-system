import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { cancelContract, createContractRequest, decideReservation, previewContract } from "@/domain/contracts/service";
import { borrowShortageFromDisplay } from "@/domain/contracts/borrow-shortage";
import { sendContractShortages } from "@/domain/contracts/shortages";
import { deliveryPlan } from "@/domain/contracts/delivery";
import { decideOutsideDisplay, floorRequestsAwaiting, handOverOutside, outsideOnlyCloseSweep } from "@/domain/contracts/outside";
import { contractState } from "@/domain/contracts/readiness";
import { cairoToday } from "@/domain/contracts/dates";
import { acceptFreedOffer, afterRelease } from "@/domain/production/offers";
import { inboxItems } from "@/domain/queries/inbox";
import { fillShortageFromStock } from "@/domain/returns/service";
import { acceptTransfer, createTransfer, dispatchTransfer } from "@/domain/transfers/service";
import { addUnits, deliverAll, inDays, loc, makeUser, makeVariant, rid, unitStates } from "../helpers/fixtures";

/**
 * Owner 2026-12-25 (DECISIONS 126): "مينفعش فرع ياخد من فرع تاني اصلا الا بموافقة مدير الشركة" —
 * a displayed set that is not on the system, a system piece, a freed piece, a transfer.
 */
const number = (p: string) => `${p}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`;
const customer = { customerName: "عميل", customerPhone: "01012345678" };
const notes = (userId: string, type: string) => prisma.notification.findMany({ where: { userId, type }, orderBy: { createdAt: "asc" } });
let sales: Actor, bm: Actor, hlwBm: Actor, wh: Actor, ceo: Actor;
let categoryId: string, hlw: { id: string; nameAr: string }, nsr: { id: string; nameAr: string };

beforeAll(async () => {
  sales = await makeUser("SALES", "NSR");
  bm = await makeUser("BRANCH_MANAGER", "NSR");
  hlwBm = await makeUser("BRANCH_MANAGER", "HLW");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  ceo = await makeUser("CEO");
  hlw = await loc("HLW");
  nsr = await loc("NSR");
  categoryId = (await prisma.category.findFirstOrThrow({ where: { nameAr: "انتريهات" } })).id;
});

const floorSet = (placeId: string, note = "ركنة رمادي معروضة") => ({ kind: "DISPLAY" as const, categoryId, qty: 1, note, displayLocationId: placeId });
const itemOf = (contractId: string) => prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId } });

async function floorContract(actor: Actor, placeId: string, over: { lines?: { variantId: string; kind: "SET"; qty: number }[]; promised?: string } = {}) {
  const c = await createContractRequest(actor, {
    requestId: rid(), contractNumber: number("FLR"), ...customer, promisedDeliveryDate: over.promised ?? inDays(3), lines: over.lines ?? [], outside: [floorSet(placeId)],
  });
  return { ...c, item: await itemOf(c.contractId) };
}

describe("«من المعرض – خارج السيستم» from another showroom", () => {
  it("asks the company manager, naming who takes from whose floor; nothing closes before he agrees", async () => {
    const pv = await previewContract(prisma, sales, { lines: [], outside: [floorSet(hlw.id), floorSet(nsr.id)] });
    expect(pv.outside.map((o) => o.otherPlace)).toEqual([hlw.nameAr, null]);

    const c = await floorContract(sales, hlw.id);
    expect(c.item).toMatchObject({ status: "OPEN", approvedAt: null });
    expect(c.item.approvalRequestedAt).not.toBeNull();
    expect((await notes(ceo.id, "outside.floor_pending")).at(-1)).toMatchObject({ titleAr: `${nsr.nameAr} عايز ياخد من أرضية ${hlw.nameAr}`, link: "/dashboard#outside-approvals" });
    expect((await notes(hlwBm.id, "contract.outside_display")).at(-1)!.bodyAr).toContain("مستني موافقة مدير الشركة");
    expect((await notes(bm.id, "outside.floor_waiting")).at(-1)!.titleAr).toContain(c.contractNumber);
    expect((await floorRequestsAwaiting(ceo)).find((r) => r.id === c.item.id)).toMatchObject({ branch: nsr.nameAr, place: hlw.nameAr, salesName: sales.nameAr, contractNumber: c.contractNumber });
    expect(await floorRequestsAwaiting(bm)).toEqual([]);

    const s = (await contractState(prisma, c.contractId))!;
    expect(s).toMatchObject({ ready: false, floorWaiting: 1 });
    expect(s.waits.join()).toContain(`مستني موافقة مدير الشركة ياخد من أرضية ${hlw.nameAr}`);
    await expect(handOverOutside(bm, { requestId: rid(), contractId: c.contractId })).rejects.toThrow(/مستني موافقة مدير الشركة/);
    // Housekeeping leaves it open on the customer's day too.
    await prisma.contract.update({ where: { id: c.contractId }, data: { promisedDeliveryDate: new Date(`${cairoToday()}T00:00:00Z`) } });
    await outsideOnlyCloseSweep();
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("OPEN");

    for (const who of [sales, bm, hlwBm, wh]) {
      await expect(decideOutsideDisplay(who, { requestId: rid(), itemId: c.item.id, approve: true })).rejects.toThrow(/لمدير الشركة/);
    }
    await decideOutsideDisplay(ceo, { requestId: rid(), itemId: c.item.id, approve: true });
    expect(await itemOf(c.contractId)).toMatchObject({ status: "OPEN", approvedBy: ceo.id });
    expect((await floorRequestsAwaiting(ceo)).some((r) => r.id === c.item.id)).toBe(false);
    for (const id of [sales.id, bm.id]) expect((await notes(id, "outside.floor_approved")).at(-1)!.titleAr).toContain(c.contractNumber);
    expect((await notes(hlwBm.id, "contract.outside_display")).at(-1)!.titleAr).toContain("وافق");
    expect(await prisma.auditLog.count({ where: { entityId: c.item.id, action: "outside.floor_approve" } })).toBe(1);
    await expect(decideOutsideDisplay(ceo, { requestId: rid(), itemId: c.item.id, approve: false, reason: "غيّرت رأيي" })).rejects.toThrow(/اتاخد فيه قرار/);
    await handOverOutside(bm, { requestId: rid(), contractId: c.contractId });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");
  });

  it("holds back a contract whose standard pieces are ready; the approval makes it ready", async () => {
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    const c = await floorContract(bm, hlw.id, { lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
    expect((await contractState(prisma, c.contractId))!.ready).toBe(false);
    await expect(deliveryPlan(prisma, wh, c.contractId)).rejects.toThrow(/مدير الشركة/);
    expect(await notes(bm.id, "contract.ready").then((n) => n.filter((x) => x.titleAr.includes(c.contractNumber)))).toHaveLength(0);
    await decideOutsideDisplay(ceo, { requestId: rid(), itemId: c.item.id, approve: true });
    expect((await contractState(prisma, c.contractId))!).toMatchObject({ ready: true, floorWaiting: 0 });
    expect(await notes(bm.id, "contract.ready").then((n) => n.filter((x) => x.titleAr.includes(c.contractNumber)))).toHaveLength(1);
    expect((await deliverAll(wh, c.contractId)).contractDelivered).toBe(true);
  });

  it("refusing needs a reason, takes the line off and tells both branches; the contract is not closed as delivered", async () => {
    const c = await floorContract(bm, hlw.id);
    await expect(decideOutsideDisplay(ceo, { requestId: rid(), itemId: c.item.id, approve: false, reason: " " })).rejects.toThrow(/سبب الرفض/);
    await decideOutsideDisplay(ceo, { requestId: rid(), itemId: c.item.id, approve: false, reason: "محجوز لعرض تاني" });
    expect(await itemOf(c.contractId)).toMatchObject({ status: "CANCELLED", rejectedBy: ceo.id, rejectReason: "محجوز لعرض تاني" });
    expect((await notes(bm.id, "outside.floor_rejected")).at(-1)!.bodyAr).toContain("محجوز لعرض تاني");
    expect((await notes(hlwBm.id, "contract.outside_display")).at(-1)!.titleAr).toContain("فاضل معروض");
    await expect(handOverOutside(bm, { requestId: rid(), contractId: c.contractId })).rejects.toThrow(/اتلغى/);
    await prisma.contract.update({ where: { id: c.contractId }, data: { promisedDeliveryDate: new Date(`${cairoToday()}T00:00:00Z`) } });
    await outsideOnlyCloseSweep();
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("OPEN");
  });

  it("a cancelled contract leaves his list and tells the showroom; the branch's own floor asks nobody", async () => {
    const c = await floorContract(bm, hlw.id);
    await cancelContract(bm, { requestId: rid(), contractId: c.contractId, reason: "العميل رجع في كلامه" });
    expect((await floorRequestsAwaiting(ceo)).some((r) => r.id === c.item.id)).toBe(false);
    expect((await notes(hlwBm.id, "contract.outside_display")).at(-1)!.bodyAr).toContain("العقد اتلغى");
    await expect(decideOutsideDisplay(ceo, { requestId: rid(), itemId: c.item.id, approve: true })).rejects.toThrow(/اتاخد فيه قرار|اتقفل/);

    const before = (await notes(ceo.id, "outside.floor_pending")).length;
    const own = await floorContract(bm, nsr.id);
    expect(own.item.approvalRequestedAt).toBeNull();
    expect((await notes(ceo.id, "outside.floor_pending")).length).toBe(before);
    await handOverOutside(bm, { requestId: rid(), contractId: own.contractId });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: own.contractId } })).status).toBe("DELIVERED");
  });
});

describe("system pieces in another branch", () => {
  it("a piece in stock there is never taken by itself; it is offered as a request the CEO decides", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const sku = v.skus["سرير"]!.id;
    const [there] = await addUnits(sku, "HLW", 1); // IN_STOCK in a showroom: a return, a found piece
    const line = { variantId: v.variant.id, kind: "SET" as const, qty: 1 };
    const pv = await previewContract(prisma, bm, { lines: [line] });
    expect(pv.pieces[0]).toMatchObject({ available: 0, willHold: 0, short: 1 });
    expect(pv.borrow[0]!.options.map((o) => o.locationId)).toEqual([hlw.id]);
    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("OTH"), ...customer, promisedDeliveryDate: inDays(5), lines: [line] });
    expect(c).toMatchObject({ held: 0, short: 1 });
    const req = await prisma.contractRequirement.findFirstOrThrow({ where: { contractId: c.contractId } });
    await expect(fillShortageFromStock(bm, { requestId: rid(), contractId: c.contractId, requirementId: req.id })).rejects.toThrow();
    expect((await unitStates([there!]))[0]!.commitment).toBe("FREE");

    const b = await borrowShortageFromDisplay(bm, { requestId: rid(), contractId: c.contractId, fromLocationId: hlw.id, requirementIds: [req.id] });
    expect((await unitStates([there!]))[0]!.commitment).toBe("HELD");
    await expect(decideReservation(bm, { requestId: rid(), reservationId: b.reservationId, approve: true })).rejects.toThrow(/لمدير الشركة/);
    await decideReservation(ceo, { requestId: rid(), reservationId: b.reservationId, approve: true });
    expect((await unitStates([there!]))[0]!.commitment).toBe("RESERVED");
  });

  it("a piece freed in a showroom is offered to that branch only, and an older offer can't be accepted", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const sku = v.skus["سرير"]!.id;
    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("OFR"), ...customer, promisedDeliveryDate: inDays(5), lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
    const requirement = await prisma.contractRequirement.findFirstOrThrow({ where: { contractId: c.contractId } });
    await sendContractShortages(bm, { requestId: rid(), contractId: c.contractId });
    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requirementId: requirement.id } });
    const [there] = await addUnits(sku, "HLW", 1);
    await prisma.$transaction((tx) => afterRelease(tx, bm, [{ unitId: there!, pieceSkuId: sku }]));
    expect(await prisma.scheduledOffer.count({ where: { unitId: there! } })).toBe(0);
    const old = await prisma.scheduledOffer.create({ data: { unitId: there!, requestLineId: line.id, managerId: bm.id } });
    expect((await inboxItems(bm.id, nsr.id)).offers.some((o) => o.offer.id === old.id)).toBe(false);
    await expect(acceptFreedOffer(bm, { requestId: rid(), offerId: old.id })).rejects.toThrow(/بموافقة مدير الشركة/);
    // In his own showroom, or in the warehouse, it is offered as before.
    const [here] = await addUnits(sku, "NSR", 1);
    const [stock] = await addUnits(sku, "WH1", 1);
    await prisma.$transaction((tx) => afterRelease(tx, bm, [{ unitId: here!, pieceSkuId: sku }, { unitId: stock!, pieceSkuId: sku }]));
    for (const id of [here!, stock!]) expect(await prisma.scheduledOffer.count({ where: { unitId: id, managerId: bm.id } })).toBe(1);
  });

  it("no transfer leaves a showroom without the CEO, whatever its reason", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const [unit] = await addUnits(v.skus["سرير"]!.id, "HLW", 1, "ON_DISPLAY");
    const serial = (await unitStates([unit!]))[0]!.serial;
    const t = await createTransfer(wh, { requestId: rid(), fromLocationId: hlw.id, toLocationId: nsr.id, reason: "DELIVERY", scans: [serial] });
    expect(t.needsAcceptance).toBe(true);
    await expect(dispatchTransfer(wh, { requestId: rid(), transferId: t.id })).rejects.toThrow(/موافقة مدير الشركة/);
    await expect(acceptTransfer(hlwBm, { requestId: rid(), transferId: t.id })).rejects.toThrow(/لمدير الشركة/);
    await acceptTransfer(ceo, { requestId: rid(), transferId: t.id });
    expect((await dispatchTransfer(wh, { requestId: rid(), transferId: t.id })).count).toBe(1);
  });
});
