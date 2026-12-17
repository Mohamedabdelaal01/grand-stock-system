import { beforeAll, describe, expect, it } from "vitest";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, decideReservation } from "@/domain/contracts/service";
import { advanceProduction, createProductionRequest, receiveProduction } from "@/domain/production/service";
import { approvePartialDelivery, checkDeliveryScan, deliverContract, deliveryPlan } from "@/domain/contracts/delivery";
import { contractState } from "@/domain/contracts/readiness";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { deliverableContracts } from "@/domain/queries/contracts";
import { contractsAwaitingCompletion } from "@/domain/queries/ops";
import { addUnits, deliverAll, inDays, loc, makePdf, makeUser, makeVariant, reqStatus, rid, unitStates, withSetting } from "../helpers/fixtures";

let sales: Actor, manager: Actor, otherManager: Actor, wh: Actor, uph: Actor, wood: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "HLW");
  manager = await makeUser("BRANCH_MANAGER", "HLW");
  otherManager = await makeUser("BRANCH_MANAGER", "AIN");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
});

/** Sofa in stock (reserved after approval) + bed made by WOOD. */
async function sofaInStockBedInFactory() {
  const sofa = await makeVariant([["كنبة 3", 1]], "انتريهات");
  const bed = await makeVariant([["سرير", 1]], "غرف نوم");
  const [sofaUnit] = await addUnits(sofa.skus["كنبة 3"]!.id, "WH1", 1);
  const number = `WD-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
  const c = await createContractRequest(sales, {
    requestId: rid(), contractNumber: number, customerName: "عميل كامل", customerPhone: "01012345678", promisedDeliveryDate: inDays(20),
    lines: [{ variantId: sofa.variant.id, kind: "SET", qty: 1 }, { variantId: bed.variant.id, kind: "SET", qty: 1 }],
  });
  await decideReservation(manager, { requestId: rid(), reservationId: c.reservationId!, approve: true });
  // Owner 2026-12-17: approving sends the missing bed to the factory on its own.
  const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: c.contractId, variantId: bed.variant.id, isAuto: true } });
  return { number, contractId: c.contractId, sofaUnit: sofaUnit!, pr, bed };
}

async function makeAndReceive(factory: Actor, prId: string) {
  await advanceProduction(factory, { requestId: rid(), productionRequestId: prId, to: "IN_PROGRESS", expectedReadyDate: inDays(5) });
  await advanceProduction(factory, { requestId: rid(), productionRequestId: prId, to: "READY" });
  const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: prId } });
  return receiveProduction(wh, { requestId: rid(), productionRequestId: prId, warehouseId: (await loc("WH1")).id, lines: [{ lineId: line.id, qty: 1 }] });
}

const notes = (user: Actor, type: string, number: string) => prisma.notification.count({ where: { userId: user.id, type, titleAr: { contains: number } } });

describe("follow-up 03 D1/D2: readiness and early parts", () => {
  it("an incomplete contract is refused with what it waits for; the warehouse sees it waiting; ready fires once when whole", async () => {
    const s = await sofaInStockBedInFactory();
    let st = (await contractState(prisma, s.contractId))!;
    expect(st.ready).toBe(false);
    expect(st.reserved).toBe(1);
    await expect(deliveryPlan(prisma, wh, s.contractId)).rejects.toThrow(/مش جاهز للتسليم[\s\S]*قسم غرف النوم/);
    const [u] = await unitStates([s.sofaUnit]);
    await expect(checkDeliveryScan(wh, { contractId: s.contractId, scan: u!.serial })).rejects.toThrow(/العقد كامل مرة واحدة/);
    await expect(deliverContract(wh, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit] })).rejects.toThrow(/مش جاهز/);
    expect((await deliverableContracts(wh)).map((c) => c.id)).not.toContain(s.contractId);
    const waiting = (await contractsAwaitingCompletion(500)).waiting.find((w) => w.id === s.contractId);
    expect(waiting).toMatchObject({ reserved: 1, owed: 2 });
    expect(waiting!.waits.join(" ")).toMatch(/مستني قسم غرف النوم/);
    expect(await notes(sales, "contract.ready", s.number)).toBe(0);

    await makeAndReceive(wood, s.pr.id);
    st = (await contractState(prisma, s.contractId))!;
    expect(st.ready).toBe(true);
    expect(await notes(sales, "contract.ready", s.number)).toBe(1);
    expect(await notes(sales, "contract.part_arrived", s.number)).toBe(0);
    await withTx((tx) => notifyIfReadyForDelivery(tx, s.contractId));
    expect(await notes(sales, "contract.ready", s.number)).toBe(1);
    expect((await deliverableContracts(wh)).map((c) => c.id)).toContain(s.contractId);

    const d = await deliverAll(wh, s.contractId);
    expect(d).toMatchObject({ delivered: 2, required: 2, contractDelivered: true });
  });

  it("one part arriving while another division still works sends part_arrived, not ready", async () => {
    const sofa = await makeVariant([["كنبة 2", 1]], "انتريهات");
    const bed = await makeVariant([["سرير", 1]], "غرف نوم");
    const number = `PA-${Date.now()}`;
    const c = await createContractRequest(sales, {
      requestId: rid(), contractNumber: number, customerName: "عميل جزء", customerPhone: "01012345678", promisedDeliveryDate: inDays(20),
      lines: [{ variantId: sofa.variant.id, kind: "SET", qty: 1 }, { variantId: bed.variant.id, kind: "SET", qty: 1 }],
    });
    const rs = await reqStatus(c.contractId);
    const make = async (v: typeof sofa, piece: string) =>
      createProductionRequest(manager, {
        requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: v.variant.id, attachmentId: (await makePdf(manager.id)).id,
        lines: [{ pieceSkuId: v.skus[piece]!.id, qty: 1, requirementId: rs.find((r) => r.pieceSkuId === v.skus[piece]!.id)!.requirementId }],
      });
    const sofaPr = await make(sofa, "كنبة 2");
    await make(bed, "سرير");
    await makeAndReceive(uph, sofaPr.id);
    expect(await notes(sales, "contract.part_arrived", number)).toBe(1);
    expect(await notes(manager, "contract.part_arrived", number)).toBe(1);
    expect(await notes(sales, "contract.ready", number)).toBe(0);
    // WhatsApp is off by default for this one.
    expect(await prisma.whatsappDelivery.count({ where: { eventType: "contract.part_arrived", userId: { in: [sales.id, manager.id] } } })).toBe(0);
  });

  it("units in two places: ready, and each place hands over its own part (DECISIONS 93)", async () => {
    const v = await makeVariant([["فوتيه", 1], ["ترابيزة وسط", 1]], "انتريهات");
    await addUnits(v.skus["فوتيه"]!.id, "WH1", 1);
    await addUnits(v.skus["ترابيزة وسط"]!.id, "HLW", 1, "ON_DISPLAY");
    const c = await createContractRequest(manager, {
      requestId: rid(), contractNumber: `TL-${Date.now()}`, customerName: "عميل مكانين", customerPhone: "01012345678", promisedDeliveryDate: inDays(10),
      lines: [
        { variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["فوتيه"]!.id, qty: 1 },
        { variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["ترابيزة وسط"]!.id, qty: 1, fromDisplay: true },
      ],
    });
    if (c.reservationId) await decideReservation(manager, { requestId: rid(), reservationId: c.reservationId, approve: true }).catch(() => undefined);
    const st = (await contractState(prisma, c.contractId))!;
    expect(st.reserved).toBe(2);
    expect(st.locationIds).toHaveLength(2);
    expect(st.ready).toBe(true);
    expect((await deliverableContracts(wh)).some((x) => x.id === c.contractId)).toBe(true);
    expect((await deliverableContracts(manager)).some((x) => x.id === c.contractId)).toBe(true);

    const hlw = await loc("HLW");
    const whPlan = await deliveryPlan(prisma, wh, c.contractId);
    expect(whPlan.units.map((u) => u.piece)).toEqual([expect.stringContaining("فوتيه")]);
    expect(whPlan.others).toEqual([{ locationName: hlw.nameAr, count: 1 }]);
    const first = await deliverContract(wh, { requestId: rid(), contractId: c.contractId, unitIds: whPlan.units.map((u) => u.unitId) });
    expect(first).toMatchObject({ units: 1, contractDelivered: false, partial: false });
    await expect(deliveryPlan(prisma, wh, c.contractId)).rejects.toThrow(/مفيش قطع للعقد ده في المخزن/);
    await expect(deliveryPlan(prisma, otherManager, c.contractId)).rejects.toThrow(/مش|مفيش/);

    const mPlan = await deliveryPlan(prisma, manager, c.contractId);
    expect(mPlan.others).toEqual([]);
    const last = await deliverContract(manager, { requestId: rid(), contractId: c.contractId, unitIds: mPlan.units.map((u) => u.unitId) });
    expect(last.contractDelivered).toBe(true);
  });
});

describe("follow-up 03 D3: partial-delivery exception", () => {
  it("does not exist while PARTIAL_DELIVERY_EXCEPTION is false", async () => {
    const s = await sofaInStockBedInFactory();
    await expect(approvePartialDelivery(manager, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "العميل طلب كتابة" })).rejects.toMatchObject({ status: 403 });
  });

  it("the branch manager allows one partial delivery of listed units for 48 hours", async () => {
    await withSetting("partialDeliveryException", true, async () => {
      const s = await sofaInStockBedInFactory();
      await expect(approvePartialDelivery(otherManager, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "طلب العميل" })).rejects.toMatchObject({ status: 403 });
      await expect(approvePartialDelivery(wh, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "طلب العميل" })).rejects.toMatchObject({ status: 403 });
      await expect(approvePartialDelivery(manager, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "" })).rejects.toThrow();
      const a = await approvePartialDelivery(manager, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "العميل طلب كتابة الانتريه الأول" });
      expect(a.units).toBe(1);
      expect(a.expiresAt.getTime() - Date.now()).toBeGreaterThan(47 * 3600_000);
      await expect(approvePartialDelivery(manager, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "تاني" })).rejects.toThrow(/لسه شغالة/);
      expect((await deliverableContracts(wh)).find((c) => c.id === s.contractId)?.partial).toBe(true);

      const d = await deliverContract(wh, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit] });
      expect(d).toMatchObject({ delivered: 1, required: 2, contractDelivered: false, partial: true });
      const row = await prisma.partialDeliveryApproval.findUniqueOrThrow({ where: { id: a.approvalId } });
      expect(row.usedAt).not.toBeNull();
      expect(row.usedBy).toBe(wh.id);
      expect((await prisma.contract.findUniqueOrThrow({ where: { id: s.contractId } })).status).toBe("OPEN");
      expect(await prisma.auditLog.count({ where: { entityId: s.contractId, action: "delivery.partial_approval" } })).toBe(1);
      // Used once: nothing else can go out until the contract is whole.
      await expect(deliveryPlan(prisma, wh, s.contractId)).rejects.toThrow(/مش جاهز/);
    });
  });

  it("an expired approval can't be used", async () => {
    await withSetting("partialDeliveryException", true, async () => {
      const s = await sofaInStockBedInFactory();
      const a = await approvePartialDelivery(manager, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit], reason: "العميل طلب كتابة" });
      await prisma.partialDeliveryApproval.update({ where: { id: a.approvalId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await expect(deliverContract(wh, { requestId: rid(), contractId: s.contractId, unitIds: [s.sofaUnit] })).rejects.toThrow(/مش جاهز/);
    });
  });
});
