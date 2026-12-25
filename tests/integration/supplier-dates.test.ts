import { beforeAll, describe, expect, it } from "vitest";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, previewContract, updatePromisedDate } from "@/domain/contracts/service";
import { decideFarContract } from "@/domain/contracts/far";
import { promisedDateFloor, promisedDateFloorFor } from "@/domain/contracts/date-floor";
import { finishOutside } from "@/domain/contracts/outside";
import { advanceProduction, createProductionRequest, orderFromSupplier, setFactoryInfo, setProductionSupplier } from "@/domain/production/service";
import { coordinationSweep, evaluateCoordination, warehouseBy } from "@/domain/factory/coordination";
import { divisionSchedule } from "@/domain/factory/capacity";
import { addDays, dayDate, isoOf } from "@/domain/contracts/dates";
import { addUnits, inDays, loc, makePdf, makeUser, makeVariant, reqStatus, rid, withSetting } from "../helpers/fixtures";

/**
 * DECISIONS 125 (owner 2026-12-22): the date the salesperson sees counts the upholstery supplier's
 * load, a supplier that will be late shows early, and a contract's date can't be moved earlier
 * than the unfinished work allows. A test division (its own category) keeps the wood queue of
 * this file away from the other files; each test names its own supplier for the same reason.
 */
const CODE = "TFLR";
const phone = "01012345678";
const number = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
let seq = 0;
const supplierName = () => `ورشة مواعيد ${Date.now()}-${seq++}`;

let sales: Actor, bm: Actor, otherBm: Actor, uph: Actor, wood: Actor, factory: Actor, ceo: Actor;
let divisionId: string, category: string;

beforeAll(async () => {
  sales = await makeUser("SALES", "MAD");
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  otherBm = await makeUser("BRANCH_MANAGER", "AIN");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  factory = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
  const div = await prisma.factoryDivision.upsert({ where: { code: CODE }, create: { code: CODE, nameAr: "قسم تجربة المواعيد", sort: 8 }, update: {} });
  divisionId = div.id;
  category = `تجربة مواعيد ${Date.now()}`;
  await prisma.category.create({ data: { nameAr: category, divisionId } });
});

/** One set a day at `w` (7 a week, no day off), so the days don't depend on the weekday. */
const withWeek = <T>(w: string, fn: () => Promise<T>) =>
  withSetting("suppliers", ["المصنع", w], () => withSetting("supplierWeeklySets", { [w]: 7 }, () => withSetting("factoryOffDays", [], fn)));
const far = <T>(fn: () => Promise<T>) => withSetting("farContractDays", 10, () => withSetting("farReserveDays", 3, fn));

type Variant = Awaited<ReturnType<typeof makeVariant>>;

/** A three-piece sofa set (one full set = 1 for the supplier's week), made by `supplier`. */
async function sofa(supplier: string | null) {
  const v = await makeVariant([["كنبة 3", 1], ["فوتيه", 2]], "انتريهات");
  if (supplier) await prisma.productModel.update({ where: { id: v.model.id }, data: { defaultSupplier: supplier } });
  return v;
}
const setOf = (v: Variant, qty = 1) => [{ variantId: v.variant.id, kind: "SET" as const, qty }];

/** `n` full sets ordered from `supplier` today and not sent yet. */
async function atSupplier(n: number, supplier: string) {
  const wh = (await loc("WH1")).id;
  for (let i = 0; i < n; i++) {
    const v = await sofa(null);
    const pr = await createProductionRequest(bm, {
      requestId: rid(), purpose: "STOCK", variantId: v.variant.id, destinationLocationId: wh,
      lines: [{ pieceSkuId: v.skus["كنبة 3"]!.id, qty: 1 }, { pieceSkuId: v.skus["فوتيه"]!.id, qty: 2 }],
    });
    await setProductionSupplier(uph, { requestId: rid(), productionRequestId: pr.id, supplier });
    await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr.id });
  }
}

async function contract(by: Actor, lines: { variantId: string; kind: "SET"; qty: number }[], promisedInDays: number, prefix = "SD") {
  const no = number(prefix);
  const c = await createContractRequest(by, { requestId: rid(), contractNumber: no, customerName: "عميل المواعيد", customerPhone: phone, promisedDeliveryDate: inDays(promisedInDays), lines });
  return { ...c, number: no };
}

/** The branch manager's production request for everything the contract is short of in `v`. */
async function requestFor(contractId: string, v: Variant) {
  const mine = new Set(Object.values(v.skus).map((s) => s.id));
  const short = (await reqStatus(contractId)).filter((r) => r.qtyShort > 0 && mine.has(r.pieceSkuId));
  const pdf = await makePdf(bm.id);
  return createProductionRequest(bm, {
    requestId: rid(), purpose: "CONTRACT", contractId, variantId: v.variant.id, attachmentId: pdf.id,
    lines: short.map((r) => ({ pieceSkuId: r.pieceSkuId, qty: r.qtyShort, requirementId: r.requirementId })),
  });
}

const requestsOf = (contractId: string) => prisma.productionRequest.findMany({ where: { contractId }, include: { division: true }, orderBy: { createdAt: "asc" } });
const stored = async (contractId: string) => {
  const c = await prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
  return {
    promised: c.promisedDeliveryDate ? isoOf(c.promisedDeliveryDate) : null,
    earliest: c.earliestWhenPromised ? isoOf(c.earliestWhenPromised) : null,
    risk: !!c.riskNotifiedAt,
    late: !!c.lateNotifiedAt,
  };
};
const alerts = (user: Actor, no: string) =>
  prisma.notification.findMany({ where: { userId: user.id, type: "contract.promise_at_risk", titleAr: { contains: no } }, orderBy: { createdAt: "asc" } });
const count = async (user: Actor, no: string) => (await alerts(user, no)).length;
const setDate = (a: Actor, id: string, days: number) => setFactoryInfo(a, { requestId: rid(), productionRequestId: id, expectedReadyDate: inDays(days) });
const sweep = (days = 0) => withTx((tx) => coordinationSweep(tx, inDays(days)));
const move = (contractId: string, days: number, by: Actor = bm) => updatePromisedDate(by, { requestId: rid(), contractId, date: inDays(days), reason: "العميل طلب يغيّر الميعاد" });

describe("the earliest delivery day counts the upholstery supplier's load", () => {
  it("waits behind what the model's supplier has and what is still to be ordered from him", async () => {
    const w = supplierName();
    await withWeek(w, () =>
      withSetting("leadDaysUph", 2, async () => {
        const v = await sofa(w);
        // He has nothing: the factory days decide.
        expect((await previewContract(prisma, sales, { lines: setOf(v) })).earliest).toMatchObject({ day: inDays(2), supplier: null });

        await atSupplier(4, w); // busy today and the three days after
        const pv = await previewContract(prisma, sales, { lines: setOf(v) });
        expect(pv.earliest).toMatchObject({ day: inDays(5), supplier: { name: w, readyDay: inDays(4) } });
        // Two sets take him a day more.
        expect((await previewContract(prisma, sales, { lines: setOf(v, 2) })).earliest.day).toBe(inDays(6));

        // The form refuses anything before it, and the contract keeps the day it was given.
        const no = number("SD");
        const base = { contractNumber: no, customerName: "عميل المواعيد", customerPhone: phone, lines: setOf(v) };
        await expect(createContractRequest(sales, { ...base, requestId: rid(), promisedDeliveryDate: inDays(4) })).rejects.toThrow(/أقرب ميعاد تسليم متاح/);
        const c = await createContractRequest(sales, { ...base, requestId: rid(), promisedDeliveryDate: inDays(5) });
        expect(await stored(c.contractId)).toMatchObject({ promised: inDays(5), earliest: inDays(5) });

        // Its request is not ordered yet («اتطلب من المورد» not pressed) but already waits for him.
        const pr = await requestFor(c.contractId, v);
        expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).supplier).toBe(w);
        expect((await previewContract(prisma, sales, { lines: setOf(v) })).earliest).toMatchObject({ day: inDays(6), supplier: { name: w, readyDay: inDays(5) } });
      }),
    );
  });

  it("a model without a supplier, or a supplier without a weekly number, keeps the factory days", async () => {
    const w = supplierName();
    const free = supplierName();
    await withSetting("suppliers", ["المصنع", w, free], () =>
      withSetting("supplierWeeklySets", { [w]: 7 }, () =>
        withSetting("factoryOffDays", [], () =>
          withSetting("leadDaysUph", 2, async () => {
            await atSupplier(5, w);
            await atSupplier(5, free);
            const unnamed = await sofa(null);
            expect((await previewContract(prisma, sales, { lines: setOf(unnamed) })).earliest).toMatchObject({ day: inDays(2), supplier: null });
            const open = await sofa(free);
            expect((await previewContract(prisma, sales, { lines: setOf(open) })).earliest).toMatchObject({ day: inDays(2), supplier: null });
            // In stock: nothing to wait for, whoever makes it.
            const stocked = await sofa(w);
            await addUnits(stocked.skus["كنبة 3"]!.id, "WH1", 1);
            await addUnits(stocked.skus["فوتيه"]!.id, "WH1", 2);
            expect((await previewContract(prisma, sales, { lines: setOf(stocked) })).earliest).toMatchObject({ day: inDays(1), supplier: null });
          }),
        ),
      ),
    );
  });
});

describe("the day everything must be in the warehouse", () => {
  const at = (days: number) => dayDate(inDays(days));
  it("3 days before the customer's day for a far contract, the day before for another, never before the day the work allowed", () => {
    const s = { promised: inDays(30) };
    const far = at(27);
    expect(warehouseBy(s, { reserveFrom: far, earliestWhenPromised: null }, 3)).toBe(inDays(27));
    expect(warehouseBy(s, { reserveFrom: far, earliestWhenPromised: at(10) }, 3)).toBe(inDays(27));
    expect(warehouseBy(s, { reserveFrom: far, earliestWhenPromised: at(29) }, 3)).toBe(inDays(29));
    expect(warehouseBy(s, { reserveFrom: far, earliestWhenPromised: at(30) }, 3)).toBe(inDays(30));
    expect(warehouseBy(s, { reserveFrom: far, earliestWhenPromised: at(35) }, 3)).toBe(inDays(30));
    expect(warehouseBy(s, { reserveFrom: far, earliestWhenPromised: null }, 0)).toBe(inDays(29));
    expect(warehouseBy(s, { reserveFrom: null, earliestWhenPromised: null }, 3)).toBe(inDays(29));
    expect(warehouseBy(s, { reserveFrom: null, earliestWhenPromised: at(10) }, 3)).toBe(inDays(29));
    expect(warehouseBy(s, { reserveFrom: null, earliestWhenPromised: at(30) }, 3)).toBe(inDays(30));
    expect(warehouseBy({ promised: null }, { reserveFrom: far, earliestWhenPromised: null }, 3)).toBeNull();
  });
});

describe("a late supplier shows early", () => {
  it("a contract promised at the earliest day is not warned while its order is on time", () =>
    withSetting("leadDaysUph", 10, async () => {
      const v = await sofa(null);
      const c = await contract(sales, setOf(v), 10);
      const pr = await requestFor(c.contractId, v);
      await sweep();
      expect(await count(bm, c.number)).toBe(0);
      await setProductionSupplier(uph, { requestId: rid(), productionRequestId: pr.id, supplier: "المصنع" });
      // Ordered the same day: expected on the customer's day itself.
      expect((await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr.id })).expectedReadyDate).toBe(inDays(10));
      await sweep();
      expect(await count(bm, c.number)).toBe(0);
      expect(await count(ceo, c.number)).toBe(0);
      // The supplier says a day later: that is the real alert.
      await setDate(uph, pr.id, 11);
      const got = await alerts(bm, c.number);
      expect(got).toHaveLength(1);
      expect(got[0]!.titleAr).toMatch(/هيتأخر عن ميعاد العميل/);
    }));

  it("an order not placed is warned the day after its order day, once; the late alert still follows", () =>
    withSetting("leadDaysUph", 10, async () => {
      const v = await sofa(null);
      const c = await contract(sales, setOf(v), 10);
      const pr = await requestFor(c.contractId, v);
      await sweep(0);
      expect(await count(bm, c.number)).toBe(0);
      // Next day and still not ordered: 10 days from then is past the customer's day.
      await sweep(1);
      const early = await alerts(bm, c.number);
      expect(early).toHaveLength(1);
      expect(early[0]!.titleAr).toMatch(/ممكن يتأخر/);
      expect(early[0]!.bodyAr).toMatch(/لسه ما اتطلبش من المورد/);
      expect(await count(ceo, c.number)).toBe(1);
      expect(await count(uph, c.number)).toBe(1);
      expect(await count(wood, c.number)).toBe(0);
      // Not repeated by the next runs, nor re-armed by something else moving on the contract.
      await withTx((tx) => evaluateCoordination(tx, c.contractId));
      expect(await stored(c.contractId)).toMatchObject({ risk: true, late: false });
      await sweep(1);
      await sweep(2);
      expect(await count(bm, c.number)).toBe(1);

      // Ordered at last and the supplier's day is after the customer's: the second stage.
      await setProductionSupplier(uph, { requestId: rid(), productionRequestId: pr.id, supplier: "المصنع" });
      await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr.id });
      await setDate(uph, pr.id, 12);
      const both = await alerts(bm, c.number);
      expect(both.map((n) => (/ممكن/.test(n.titleAr) ? "early" : "late"))).toEqual(["early", "late"]);
      expect(await stored(c.contractId)).toMatchObject({ risk: true, late: true });
      await setDate(uph, pr.id, 13);
      expect(await count(bm, c.number)).toBe(2);
    }));

  it("only the division whose own plan is late is named and told", () =>
    withSetting("factoryDailySets", { UPH: 0, WOOD: 100 }, () =>
      withSetting("factoryOffDays", [], () =>
        withSetting("leadDaysUph", 10, async () => {
          const v = await sofa(null);
          const bed = await makeVariant([["سرير", 1]], "غرف نوم");
          const c = await contract(sales, [...setOf(v), ...setOf(bed)], 10);
          await requestFor(c.contractId, v);
          await requestFor(c.contractId, bed);
          // The bed has room in the wood queue; the sofa is still not ordered a day later.
          await sweep(1);
          const got = await alerts(bm, c.number);
          expect(got).toHaveLength(1);
          const names = await prisma.factoryDivision.findMany({ where: { code: { in: ["UPH", "WOOD"] } }, select: { code: true, nameAr: true } });
          expect(got[0]!.bodyAr).toContain(names.find((d) => d.code === "UPH")!.nameAr);
          expect(got[0]!.bodyAr).not.toContain(names.find((d) => d.code === "WOOD")!.nameAr);
          expect(await count(uph, c.number)).toBe(1);
          expect(await count(wood, c.number)).toBe(0);
        }),
      ),
    ));

  it("the late alert names the part that is late, not far work still waiting for its start day", () =>
    far(() =>
      withSetting("leadDaysUph", 10, async () => {
        const v = await sofa(null);
        const bed = await makeVariant([["سرير", 1]], "غرف نوم");
        const c = await contract(bm, [...setOf(v), ...setOf(bed)], 30);
        const prs = await requestsOf(c.contractId);
        const sofaPr = prs.find((p) => p.division.code === "UPH")!;
        expect(prs.find((p) => p.division.code === "WOOD")!.status).toBe("NEW");
        await setProductionSupplier(uph, { requestId: rid(), productionRequestId: sofaPr.id, supplier: "المصنع" });
        await orderFromSupplier(uph, { requestId: rid(), productionRequestId: sofaPr.id });
        expect(await count(bm, c.number)).toBe(0);
        await setDate(uph, sofaPr.id, 31); // the supplier's new day is after the customer's
        const got = await alerts(bm, c.number);
        expect(got.map((n) => /هيتأخر/.test(n.titleAr))).toEqual([true]);
        const names = await prisma.factoryDivision.findMany({ where: { code: { in: ["UPH", "WOOD"] } }, select: { code: true, nameAr: true } });
        expect(got[0]!.bodyAr).toContain(names.find((d) => d.code === "UPH")!.nameAr);
        // The bed has no date yet because its start day is weeks away: it is not what is late.
        expect(got[0]!.bodyAr).not.toContain(names.find((d) => d.code === "WOOD")!.nameAr);
        expect(await count(uph, c.number)).toBe(1);
        expect(await count(wood, c.number)).toBe(0);
      }),
    ));

  it("far contract: nothing before its order day, a warning the day after it", () =>
    far(() =>
      withSetting("leadDaysUph", 10, async () => {
        const v = await sofa(null);
        // The branch manager registers it himself: sent to the factory at once, ordered on day 17.
        const c = await contract(bm, setOf(v), 30);
        expect(await requestsOf(c.contractId)).toHaveLength(1);
        await sweep(0);
        await sweep(17);
        expect(await count(bm, c.number)).toBe(0);
        await sweep(18);
        const got = await alerts(bm, c.number);
        expect(got).toHaveLength(1);
        expect(got[0]!.titleAr).toMatch(/ممكن يتأخر/);
        expect(got[0]!.bodyAr).toMatch(/لسه ما اتطلبش من المورد/);
      }),
    ));

  it("far contract: a supplier who misses his day without a word is caught the day after, then alerted as late", () =>
    far(() =>
      withSetting("leadDaysUph", 10, async () => {
        const v = await sofa(null);
        const c = await contract(bm, setOf(v), 30);
        const [pr] = await requestsOf(c.contractId);
        await setProductionSupplier(uph, { requestId: rid(), productionRequestId: pr!.id, supplier: "المصنع" });
        await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr!.id });
        await setDate(uph, pr!.id, 27); // the day it must be in the warehouse
        await sweep(27);
        expect(await count(bm, c.number)).toBe(0);
        // Day 28 and nothing arrived: his day counts as today, 2 days before the customer's.
        await sweep(28);
        expect((await alerts(bm, c.number)).map((n) => /ممكن/.test(n.titleAr))).toEqual([true]);
        await sweep(29);
        await sweep(30);
        expect(await count(bm, c.number)).toBe(1);
        await sweep(31);
        expect((await alerts(bm, c.number)).map((n) => /ممكن/.test(n.titleAr))).toEqual([true, false]);
        await sweep(32);
        expect(await count(bm, c.number)).toBe(2);
      }),
    ));

  it("far contract promised at the earliest day has no days to spare, so none are asked for", () =>
    far(() =>
      withSetting("leadDaysUph", 12, async () => {
        const v = await sofa(null);
        const c = await contract(bm, setOf(v), 12);
        expect(await stored(c.contractId)).toMatchObject({ earliest: inDays(12) });
        const [pr] = await requestsOf(c.contractId);
        await sweep(0);
        await setProductionSupplier(uph, { requestId: rid(), productionRequestId: pr!.id, supplier: "المصنع" });
        expect((await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr!.id })).expectedReadyDate).toBe(inDays(12));
        await sweep(0);
        expect(await count(bm, c.number)).toBe(0);
      }),
    ));

  it("a supplier whose week is full for the order is named in the warning", async () => {
    const w = supplierName();
    await withWeek(w, () =>
      far(() =>
        withSetting("leadDaysUph", 2, async () => {
          const v = await sofa(w);
          // Four sets ordered on day 25 take him until day 28; they must be in the warehouse on day 27.
          const c = await contract(bm, setOf(v, 4), 30);
          await sweep(0);
          const got = await alerts(bm, c.number);
          expect(got).toHaveLength(1);
          expect(got[0]!.bodyAr).toMatch(/المورد مش هيلحق على حسب الشغل اللي عنده/);
          expect(got[0]!.bodyAr).toContain(`لازم يكون في المخزن`);
        }),
      ),
    );
  });

  it("two stages from the factory's own dates: «ممكن يتأخر» then «هيتأخر», each once per slip", () =>
    far(async () => {
      const bed = await makeVariant([["سرير", 1]], "غرف نوم");
      const c = await contract(bm, setOf(bed), 30);
      const [pr] = await requestsOf(c.contractId);
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr!.id, to: "IN_PROGRESS", expectedReadyDate: inDays(27) });
      expect(await count(bm, c.number)).toBe(0);
      await setDate(wood, pr!.id, 28); // after the warehouse day, before the customer's
      expect((await alerts(bm, c.number)).map((n) => /ممكن/.test(n.titleAr))).toEqual([true]);
      expect(await count(ceo, c.number)).toBe(1);
      await setDate(wood, pr!.id, 29);
      expect(await count(bm, c.number)).toBe(1);
      await setDate(wood, pr!.id, 31); // after the customer's day
      expect((await alerts(bm, c.number)).map((n) => /ممكن/.test(n.titleAr))).toEqual([true, false]);
      expect(await count(ceo, c.number)).toBe(1);
      await setDate(wood, pr!.id, 32);
      expect(await count(bm, c.number)).toBe(2);
      // Still late: no «ممكن يتأخر» after «هيتأخر».
      await setDate(wood, pr!.id, 31);
      expect(await count(bm, c.number)).toBe(2);
      // Back on time re-arms both.
      await setDate(wood, pr!.id, 20);
      expect(await stored(c.contractId)).toMatchObject({ risk: false, late: false });
      await setDate(wood, pr!.id, 28);
      expect(await count(bm, c.number)).toBe(3);
    }));
});

describe("moving a contract's date earlier stops at what the work allows", () => {
  it("work not started: its factory days; started: its expected day; later is always free", () =>
    withSetting("leadDaysWoodStandard", 7, async () => {
      const bed = await makeVariant([["سرير", 1]], "غرف نوم");
      const c = await contract(sales, setOf(bed), 20);
      // Short and no request yet.
      expect(await promisedDateFloor(prisma, c.contractId)).toMatchObject({ day: inDays(7) });
      const pr = await requestFor(c.contractId, bed);
      const floor = await promisedDateFloor(prisma, c.contractId);
      expect(floor.day).toBe(inDays(7));
      expect(floor.why).toMatch(/لسه ما بدأش في المصنع وبياخد 7 يوم/);
      await expect(move(c.contractId, 6)).rejects.toThrow(/أقرب ميعاد ممكن للعقد ده/);
      await expect(move(c.contractId, 6)).rejects.toMatchObject({ code: "PROMISED_BEFORE_FLOOR" });
      await move(c.contractId, 9);
      expect(await stored(c.contractId)).toMatchObject({ promised: inDays(9), earliest: inDays(7) });

      // Started with an expected day: that day is the floor now.
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(8) });
      expect(await promisedDateFloor(prisma, c.contractId)).toMatchObject({ day: inDays(8) });
      await expect(move(c.contractId, 7)).rejects.toThrow(/متوقع يخلص في المصنع/);
      await move(c.contractId, 8);
      // Later is never limited, even to a day the work will still miss.
      await setDate(wood, pr.id, 15);
      await move(c.contractId, 12);
      expect(await stored(c.contractId)).toMatchObject({ promised: inDays(12), earliest: inDays(8) });
      // Made and waiting for the warehouse: nothing holds the date.
      await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
      expect(await promisedDateFloor(prisma, c.contractId)).toEqual({ day: inDays(0), why: null });
      await move(c.contractId, 1);
    }));

  it("a first date on a contract without one is held the same way", () =>
    withSetting("leadDaysWoodStandard", 7, async () => {
      const bed = await makeVariant([["سرير", 1]], "غرف نوم");
      const no = number("SD");
      const c = await withSetting("promisedDateRequired", false, () =>
        createContractRequest(sales, { requestId: rid(), contractNumber: no, customerName: "عميل المواعيد", customerPhone: phone, lines: setOf(bed) }),
      );
      await expect(move(c.contractId, 3)).rejects.toThrow(/أقرب ميعاد ممكن للعقد ده/);
      await move(c.contractId, 7);
      expect(await stored(c.contractId)).toMatchObject({ promised: inDays(7), earliest: inDays(7) });
    }));

  it("upholstery: the day after its supplier would be done, then the day he gave", async () => {
    const w = supplierName();
    await withWeek(w, () =>
      withSetting("leadDaysUph", 2, async () => {
        const v = await sofa(w);
        const c = await contract(sales, setOf(v), 20);
        const pr = await requestFor(c.contractId, v);
        expect((await promisedDateFloor(prisma, c.contractId)).day).toBe(inDays(2));
        await atSupplier(6, w); // busy today and the five days after
        const floor = await promisedDateFloor(prisma, c.contractId);
        expect(floor.day).toBe(inDays(7));
        expect(floor.why).toContain(w);
        expect(floor.why).toMatch(/هيخلّص .* على حسب الشغل اللي عنده/);
        await expect(move(c.contractId, 6)).rejects.toThrow(/أقرب ميعاد ممكن للعقد ده/);

        // Ordered: he gives day 6, and the contract may come forward to it.
        expect((await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr.id })).expectedReadyDate).toBe(inDays(6));
        const ordered = await promisedDateFloor(prisma, c.contractId);
        expect(ordered.day).toBe(inDays(6));
        expect(ordered.why).toMatch(new RegExp(`متوقع من ${w}`));
        await move(c.contractId, 6);
        expect(await count(bm, c.number)).toBe(0);
      }),
    );
  });

  it("wood queue: a far contract may come forward to the day after the queue would finish it, without a warning", () =>
    far(() =>
      withSetting("factoryDailySets", { UPH: 0, WOOD: 0, [CODE]: 1 }, () =>
        withSetting("factoryOffDays", [], async () => {
          const wh = (await loc("WH1")).id;
          // Six sets ahead of it in this division's queue: today and the five days after.
          for (let i = 0; i < 6; i++) {
            const other = await makeVariant([["سرير", 1]], category);
            await createProductionRequest(bm, { requestId: rid(), purpose: "STOCK", variantId: other.variant.id, destinationLocationId: wh, lines: [{ pieceSkuId: other.skus["سرير"]!.id, qty: 1 }] });
          }
          const bed = await makeVariant([["سرير", 1]], category);
          const c = await contract(bm, setOf(bed), 30);
          const [pr] = await requestsOf(c.contractId);
          // Planned for its own start day (27), far from today's queue.
          const planned = (await divisionSchedule(prisma, divisionId))!.queue.find((q) => q.id === pr!.id)!;
          expect(planned).toMatchObject({ notBefore: inDays(27), endDay: inDays(27) });

          const floor = await promisedDateFloor(prisma, c.contractId);
          expect(floor.day).toBe(inDays(7));
          expect(floor.why).toMatch(/المصنع هيخلّص .* على حسب الشغل اللي عنده/);
          await expect(move(c.contractId, 6)).rejects.toThrow(/أقرب ميعاد ممكن للعقد ده/);
          await move(c.contractId, 7);
          expect(await stored(c.contractId)).toMatchObject({ promised: inDays(7), earliest: inDays(7) });
          // Moved to the very day the work allows: no «ممكن يتأخر» for the 3 days it no longer has.
          await sweep(0);
          expect(await count(bm, c.number)).toBe(0);
          expect(await stored(c.contractId)).toMatchObject({ risk: false, late: false });
        }),
      ),
    ));

  it("a far contract not reserved yet is not held by pieces the warehouse has free", () =>
    far(() =>
      withSetting("leadDaysWoodStandard", 7, async () => {
        const v = await makeVariant([["سرير", 1], ["كومود", 1]], "غرف نوم");
        await addUnits(v.skus["سرير"]!.id, "WH1", 1);
        const c = await contract(sales, setOf(v), 30);
        await decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: true });
        // The factory request covers both pieces; the chest of drawers is not in stock.
        expect((await promisedDateFloor(prisma, c.contractId)).day).toBe(inDays(7));
        await expect(move(c.contractId, 3)).rejects.toThrow(/أقرب ميعاد ممكن للعقد ده/);
        await addUnits(v.skus["كومود"]!.id, "WH1", 1);
        expect(await promisedDateFloor(prisma, c.contractId)).toEqual({ day: inDays(0), why: null });
        await move(c.contractId, 3);
        expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).reserveFrom).toEqual(dayDate(inDays(0)));
      }),
    ));

  it("«تصنيع» lines hold the contract until their days pass or the factory finishes them", () =>
    withSetting("outsideMadeDays", 30, () =>
      withSetting("displayRemakeDays", 15, async () => {
        const categoryId = (await prisma.category.findFirstOrThrow({ where: { nameAr: category } })).id;
        const made = { kind: "MADE" as const, categoryId, isPiece: false, qty: 1, pieces: [], note: "سرير لون جوز" };
        const no = number("SD");
        const c = await createContractRequest(bm, { requestId: rid(), contractNumber: no, customerName: "عميل المواعيد", customerPhone: phone, promisedDeliveryDate: inDays(40), lines: [], outside: [made] });
        const floor = await promisedDateFloor(prisma, c.contractId);
        expect(floor.day).toBe(inDays(30));
        expect(floor.why).toMatch(/التصنيع الخاص لسه ما خلصش/);
        await expect(move(c.contractId, 29)).rejects.toThrow(/التصنيع الخاص/);
        await move(c.contractId, 30);
        const item = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } });
        await finishOutside(factory, { requestId: rid(), itemId: item.id });
        expect(await promisedDateFloor(prisma, c.contractId)).toEqual({ day: inDays(0), why: null });

        // A displayed set made again for the customer waits 15 days, not 30.
        const display = { kind: "DISPLAY" as const, categoryId, qty: 1, note: "ترابيزة معروضة", displayLocationId: (await loc("MAD")).id, remake: true };
        const r = await createContractRequest(bm, { requestId: rid(), contractNumber: number("SD"), customerName: "عميل المواعيد", customerPhone: phone, promisedDeliveryDate: inDays(25), lines: [], outside: [display] });
        const remade = await promisedDateFloor(prisma, r.contractId);
        expect(remade.day).toBe(inDays(15));
        expect(remade.why).toMatch(/المعروض اللي بيتعمل جديد/);
        await expect(move(r.contractId, 14)).rejects.toThrow(/المعروض اللي بيتعمل جديد/);
        await move(r.contractId, 15);
      }),
    ));

  it("only whoever may move the date sees how far it can come", () =>
    withSetting("leadDaysWoodStandard", 7, async () => {
      const bed = await makeVariant([["سرير", 1]], "غرف نوم");
      const c = await contract(sales, setOf(bed), 20);
      await expect(promisedDateFloorFor(sales, c.contractId)).rejects.toMatchObject({ status: 403 });
      await expect(promisedDateFloorFor(otherBm, c.contractId)).rejects.toMatchObject({ status: 403 });
      await expect(promisedDateFloorFor(bm, rid())).rejects.toMatchObject({ status: 404 });
      const floor = await promisedDateFloorFor(bm, c.contractId);
      expect(floor.day).toBe(inDays(7));
      expect(floor.why).toMatch(/ناقص وبياخد 7 يوم في المصنع/);
      expect(addDays(floor.day, 0)).toBe(inDays(7));
    }));
});
