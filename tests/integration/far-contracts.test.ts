import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, previewContract, updatePromisedDate } from "@/domain/contracts/service";
import { decideFarContract, farReserveFrom, farReserveSweep, isDeferred } from "@/domain/contracts/far";
import { advanceProduction, receiveProduction } from "@/domain/production/service";
import { afterRelease } from "@/domain/production/offers";
import { inboxItems } from "@/domain/queries/inbox";
import { addDays, cairoToday } from "@/domain/contracts/dates";
import { addUnits, inDays, loc, makeUser, makeVariant, reqStatus, rid, unitStates, withSetting } from "../helpers/fixtures";

let sales: Actor, bm: Actor, otherBm: Actor, wh: Actor, wood: Actor, ceo: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "MAD");
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  otherBm = await makeUser("BRANCH_MANAGER", "AIN");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  ceo = await makeUser("CEO");
});

const number = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
const notes = (userId: string, type: string) => prisma.notification.findMany({ where: { userId, type }, orderBy: { createdAt: "asc" } });
const far = <T>(fn: () => Promise<T>) => withSetting("farContractDays", 10, () => withSetting("farReserveDays", 3, fn));

describe("far contracts (owner 2026-12-16)", () => {
  it("farReserveFrom: more than N days out → promised − M; N = 0 turns it off", () => {
    const s = { farContractDays: 10, farReserveDays: 3 };
    expect(farReserveFrom("2027-01-20", s, "2027-01-10")).toBeNull(); // exactly 10 days
    expect(farReserveFrom("2027-01-21", s, "2027-01-10")).toBe("2027-01-18");
    expect(farReserveFrom(null, s, "2027-01-10")).toBeNull();
    expect(farReserveFrom("2027-03-01", { ...s, farContractDays: 0 }, "2027-01-10")).toBeNull();
    expect(isDeferred({ reserveFrom: new Date("2027-01-18T00:00:00Z"), farReservedAt: null }, "2027-01-17")).toBe(true);
    expect(isDeferred({ reserveFrom: new Date("2027-01-18T00:00:00Z"), farReservedAt: null }, "2027-01-18")).toBe(false);
  });

  it("sales: nothing is held although stock exists; the manager approves → automatic factory request; on the reserve day the factory output is already there", () =>
    far(async () => {
      const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
      const stock = await addUnits(v.skus["سرير"]!.id, "WH1", 2);
      const lines = [{ variantId: v.variant.id, kind: "SET" as const, qty: 1 }];

      const pv = await previewContract(prisma, sales, { lines, promisedDeliveryDate: inDays(20) });
      expect(pv.far?.reserveFrom).toBe(addDays(inDays(20), -3));
      expect(pv.pieces.every((p) => p.willHold === 0)).toBe(true);
      expect((await previewContract(prisma, sales, { lines, promisedDeliveryDate: inDays(5) })).far).toBeNull();

      const no = number("FAR");
      const c = await createContractRequest(sales, { requestId: rid(), contractNumber: no, customerName: "عميل بعيد", customerPhone: "01012345678", promisedDeliveryDate: inDays(20), lines });
      expect(c).toMatchObject({ held: 0, short: 3, reservationId: null, far: { reserveFrom: addDays(inDays(20), -3), sentToFactory: false } });
      expect((await unitStates(stock)).every((u) => u.commitment === "FREE")).toBe(true);
      expect((await notes(bm.id, "contract.far_pending")).at(-1)?.titleAr).toContain(no);

      // Inbox: waiting for approval, not listed as a shortage to order by hand.
      const inbox = await inboxItems(bm.id, (await loc("MAD")).id);
      expect(inbox.far.map((x) => x.id)).toContain(c.contractId);
      expect(inbox.shortages.map((x) => x.contract_id)).not.toContain(c.contractId);

      await expect(decideFarContract(otherBm, { requestId: rid(), contractId: c.contractId, approve: true })).rejects.toThrow(/فرعك/);
      await expect(decideFarContract(sales, { requestId: rid(), contractId: c.contractId, approve: true })).rejects.toThrow();
      const d = await decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: true });
      expect(d).toMatchObject({ status: "APPROVED", requests: 1 });
      await expect(decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: true })).rejects.toThrow(/قرار/);
      const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: c.contractId }, include: { lines: true } });
      expect(pr).toMatchObject({ isAuto: true, purpose: "CONTRACT", attachmentId: null, status: "NEW" });
      expect(pr.lines.reduce((s, l) => s + l.qty, 0)).toBe(3);
      expect(pr.neededBy?.toISOString().slice(0, 10)).toBe(addDays(inDays(20), -3));
      expect((await notes(wood.id, "production.new")).at(-1)?.bodyAr).toContain(no);
      expect((await notes(sales.id, "contract.far_approved")).at(-1)?.titleAr).toContain(no);
      expect((await reqStatus(c.contractId)).every((r) => r.qtyShort === 0)).toBe(true);

      // A unit freed meanwhile is NOT offered to this deferred contract (R8).
      await afterRelease(prisma as never, wh, [{ unitId: stock[0]!, pieceSkuId: v.skus["سرير"]!.id }]);
      expect(await prisma.scheduledOffer.count({ where: { requestLineId: { in: pr.lines.map((l) => l.id) } } })).toBe(0);

      // The factory makes everything; on receipt it goes to the contract as before.
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(9) });
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
      await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: (await loc("WH1")).id, lines: pr.lines.map((l) => ({ lineId: l.id, qty: l.qty })) });
      expect((await reqStatus(c.contractId)).every((r) => r.qtyReserved === r.qtyRequired)).toBe(true);

      const day = new Date(Date.now() + 17 * 86400_000 + 3600_000);
      await farReserveSweep(day);
      const row = await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } });
      expect(row.farReservedAt).not.toBeNull();
      expect(await prisma.reservation.count({ where: { contractId: c.contractId, source: "FAR_AUTO" } })).toBe(0);
      expect((await unitStates(stock)).every((u) => u.commitment === "FREE")).toBe(true);
    }));

  it("the factory is late: on the reserve day the stock covers it, the late output replenishes the warehouse; what nobody has is alerted", () =>
    far(async () => {
      const v = await makeVariant([["دولاب", 1], ["تسريحة", 1]]);
      const [inStock] = await addUnits(v.skus["دولاب"]!.id, "WH1", 1);
      const no = number("FARL");
      const c = await createContractRequest(bm, { requestId: rid(), contractNumber: no, customerName: "عميل متأخر", customerPhone: "01012345678", promisedDeliveryDate: inDays(15), lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
      expect(c.far).toMatchObject({ sentToFactory: true });
      expect(c.held).toBe(0);
      const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: c.contractId }, include: { lines: true } });
      expect(pr.isAuto).toBe(true);

      const day = new Date(Date.now() + 13 * 86400_000);
      expect(cairoToday(day) >= addDays(inDays(15), -3)).toBe(true);
      const out = await farReserveSweep(day);
      expect(out.reserved).toBeGreaterThanOrEqual(1);
      expect((await unitStates([inStock!]))[0]).toMatchObject({ commitment: "RESERVED" });
      expect(await prisma.reservation.count({ where: { contractId: c.contractId, source: "FAR_AUTO", status: "APPROVED" } })).toBe(1);
      const short = await notes(bm.id, "contract.far_short");
      expect(short.at(-1)?.titleAr).toContain(no);
      expect(short.at(-1)?.titleAr).toContain("1 قطعة");
      expect((await notes(ceo.id, "contract.far_short")).length).toBeGreaterThan(0);
      // Runs once.
      await farReserveSweep(day);
      expect(await prisma.reservation.count({ where: { contractId: c.contractId, source: "FAR_AUTO" } })).toBe(1);

      // The late factory output: the wardrobe is extra (stays FREE), the dressing table goes to the contract.
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(14) });
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
      const rec = await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: (await loc("WH1")).id, lines: pr.lines.map((l) => ({ lineId: l.id, qty: l.qty })) });
      const made = await unitStates(rec.units.map((u) => u.id));
      const wardrobe = made.find((u) => u.pieceSkuId === v.skus["دولاب"]!.id)!;
      const table = made.find((u) => u.pieceSkuId === v.skus["تسريحة"]!.id)!;
      expect(wardrobe.commitment).toBe("FREE");
      expect(table.commitment).toBe("RESERVED");
      const st = await reqStatus(c.contractId);
      expect(st.every((r) => r.qtyReserved === r.qtyRequired)).toBe(true);
    }));

  it("rejected: no factory request, no automatic reservation; moving the date moves the reserve day", () =>
    far(async () => {
      const v = await makeVariant([["نيش", 1]], "غرف سفرة");
      const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("FARR"), customerName: "عميل", customerPhone: "01012345678", promisedDeliveryDate: inDays(30), lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
      await updatePromisedDate(bm, { requestId: rid(), contractId: c.contractId, date: inDays(40), reason: "العميل أجّل" });
      expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).reserveFrom?.toISOString().slice(0, 10)).toBe(addDays(inDays(40), -3));
      await expect(decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: false, reason: "" })).rejects.toThrow();
      await decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: false, reason: "العميل لسه هيأكد" });
      expect((await notes(sales.id, "contract.far_rejected")).at(-1)?.bodyAr).toContain("العميل لسه هيأكد");
      expect(await prisma.productionRequest.count({ where: { contractId: c.contractId } })).toBe(0);
      // Now it is an ordinary shortage the manager handles by hand.
      const inbox = await inboxItems(bm.id, (await loc("MAD")).id);
      expect(inbox.shortages.map((x) => x.contract_id)).toContain(c.contractId);
      await farReserveSweep(new Date(Date.now() + 45 * 86400_000));
      expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).farReservedAt).toBeNull();
    }));

  it("a near contract still holds from stock as before", () =>
    far(async () => {
      const v = await makeVariant([["سرير", 1]]);
      await addUnits(v.skus["سرير"]!.id, "WH1", 1);
      const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("NEAR"), customerName: "عميل", customerPhone: "01012345678", promisedDeliveryDate: inDays(7), lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
      expect(c).toMatchObject({ held: 1, far: null, reservationStatus: "PENDING" });
    }));
});
