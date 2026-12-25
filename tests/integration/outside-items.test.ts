import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { cancelContract, createContractRequest, previewContract } from "@/domain/contracts/service";
import { decideFarContract } from "@/domain/contracts/far";
import { decideOutsideDisplay, finishOutside, handOverOutside, markOutsideArrived, orderOutsideFromSupplier, outsideOnTheWay, outsideOnlyCloseSweep } from "@/domain/contracts/outside";
import { contractState } from "@/domain/contracts/readiness";
import { factorySheet } from "@/domain/queries/production";
import { contractMilestones } from "@/domain/contracts/milestones";
import { divisionSchedule } from "@/domain/factory/capacity";
import { supplierLoads } from "@/domain/factory/supplier-capacity";
import { addDays, cairoToday, dayDate } from "@/domain/contracts/dates";
import { contractViews } from "@/domain/queries/contracts";
import { addUnits, deliverAll, inDays, loc, makeUser, makeVariant, rid, withSetting } from "../helpers/fixtures";

/**
 * Owner 2026-12-21 (DECISIONS 119): «تصنيع» and «من المعرض – خارج السيستم» lines. The old system
 * makes and hands them over; the new one only counts the factory room a «تصنيع» line takes.
 * A test division (its own category) keeps the wood queue away from the other files.
 */
const CODE = "TOUT";
const phone = "01012345678";
const number = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
let sales: Actor, bm: Actor, wh: Actor, factory: Actor, uphFactory: Actor;
let divisionId: string, categoryId: string, uphCategoryId: string;

beforeAll(async () => {
  sales = await makeUser("SALES", "NSR");
  bm = await makeUser("BRANCH_MANAGER", "NSR");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  factory = await makeUser("FACTORY_MANAGER");
  uphFactory = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  const div = await prisma.factoryDivision.upsert({ where: { code: CODE }, create: { code: CODE, nameAr: "قسم تجربة التصنيع الخاص", sort: 9 }, update: {} });
  divisionId = div.id;
  categoryId = (await prisma.category.create({ data: { nameAr: `تجربة تصنيع ${Date.now()}`, divisionId } })).id;
  uphCategoryId = (await prisma.category.findFirstOrThrow({ where: { nameAr: "انتريهات" } })).id;
});

const made = (over: Partial<{ categoryId: string; isPiece: boolean; qty: number; pieces: { name: string; qty: number }[]; note: string }> = {}) => ({
  kind: "MADE" as const,
  categoryId,
  isPiece: false,
  qty: 1,
  pieces: [] as { name: string; qty: number }[],
  note: "سرير لون جوز",
  ...over,
});

const withQueue = <T>(fn: () => Promise<T>) =>
  withSetting("factoryDailySets", { UPH: 0, WOOD: 0, [CODE]: 2 }, () => withSetting("factoryOffDays", [], fn));

describe("«تصنيع» lines (DECISIONS 119)", () => {
  it("push the whole contract to outsideMadeDays; «من المعرض» alone does not", () =>
    withSetting("outsideMadeDays", 30, async () => {
      const today = cairoToday();
      const v = await makeVariant([["سرير", 1]]);
      await addUnits(v.skus["سرير"]!.id, "WH1", 1);
      const lines = [{ variantId: v.variant.id, kind: "SET" as const, qty: 1 }];
      const pv = await previewContract(prisma, sales, { lines, outside: [made()] });
      expect(pv.earliest).toMatchObject({ day: addDays(today, 30), longest: { label: "التصنيع الخاص", days: 30 } });
      expect(pv.outside).toEqual([expect.objectContaining({ kind: "MADE", note: "سرير لون جوز" })]);

      const display = { kind: "DISPLAY" as const, categoryId, qty: 1, note: "كرسي هزاز", displayLocationId: (await loc("NSR")).id };
      const pv2 = await previewContract(prisma, sales, { lines, outside: [display] });
      expect(pv2.earliest.day).toBe(addDays(today, 1));

      await expect(
        createContractRequest(sales, { requestId: rid(), contractNumber: number("OUT"), customerName: "أحمد", customerPhone: phone, promisedDeliveryDate: addDays(today, 20), lines, outside: [made()] }),
      ).rejects.toThrow(/أقرب ميعاد تسليم متاح/);
      await expect(previewContract(prisma, sales, { lines: [], outside: [] })).rejects.toThrow(/ضيف قطعة/);
      await expect(previewContract(prisma, sales, { lines: [], outside: [{ ...display, displayLocationId: null }] })).rejects.toThrow(/اختار المعرض/);
      await expect(previewContract(prisma, sales, { lines: [], outside: [made({ isPiece: true })] })).rejects.toThrow(/علّم القطع/);
      // A displayed set is sold whole, never as pieces.
      await expect(previewContract(prisma, sales, { lines: [], outside: [{ ...display, isPiece: true, pieces: [{ name: "فوتيه", qty: 2 }] }] })).rejects.toThrow(/طقم كامل/);
    }));

  it("a displayed piece is made again (not held) in a contract with «تصنيع» or when asked; taken as it is only soon", () =>
    withSetting("outsideMadeDays", 30, () =>
      withSetting("displayRemakeDays", 15, async () => {
        const today = cairoToday();
        const nsr = (await loc("NSR")).id;
        const display = { kind: "DISPLAY" as const, categoryId, qty: 1, note: "ترابيزة معروضة", displayLocationId: nsr };
        // With «تصنيع»: the displayed piece becomes «تصنيع» too, the whole contract waits 30 days.
        const pv = await previewContract(prisma, sales, { lines: [], outside: [made(), display] });
        expect(pv.outside.map((o) => o.kind)).toEqual(["MADE", "MADE"]);
        expect(pv.outside[1]!.note).toContain("زي المعروض في");
        expect(pv.earliest.day).toBe(addDays(today, 30));
        // Asked to make it again: 15 days.
        const pv2 = await previewContract(prisma, sales, { lines: [], outside: [{ ...display, remake: true }] });
        expect(pv2.outside[0]!.kind).toBe("MADE");
        expect(pv2.earliest).toMatchObject({ day: addDays(today, 15), longest: { label: "المعروض اللي بيتعمل جديد", days: 15 } });
        const c = await createContractRequest(bm, {
          requestId: rid(), contractNumber: number("RMK"), customerName: "رنا", customerPhone: phone, promisedDeliveryDate: addDays(today, 15),
          lines: [], outside: [{ ...display, remake: true }],
        });
        expect(await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } })).toMatchObject({ kind: "MADE", divisionId, displayLocationId: null });
        await cancelContract(bm, { requestId: rid(), contractId: c.contractId, reason: "تجربة بس" });
        // Taken as it is, it is not held in the showroom for weeks.
        await withSetting("farContractDays", 10, () =>
          expect(
            createContractRequest(bm, {
              requestId: rid(), contractNumber: number("RMK"), customerName: "رنا", customerPhone: phone, promisedDeliveryDate: addDays(today, 20),
              lines: [], outside: [display],
            }),
          ).rejects.toThrow(/يتعمله جديد/),
        );
      }),
    ));

  it("take room in the wood queue (set = 1, piece = a fifth) only after the branch manager approves, until «خلصت»", () =>
    withQueue(() =>
      withSetting("farContractDays", 10, () =>
        withSetting("outsideMadeDays", 30, async () => {
          const today = cairoToday();
          const c = await createContractRequest(sales, {
            requestId: rid(), contractNumber: number("OUT"), customerName: "منى", customerPhone: phone, promisedDeliveryDate: addDays(today, 30),
            lines: [], outside: [made({ qty: 2 }), made({ isPiece: true, qty: 9, pieces: [{ name: "كومود", qty: 1 }, { name: "تسريحة", qty: 1 }, { name: "كومود", qty: 1 }], note: "كومود لون خاص" })],
          });
          expect(c).toMatchObject({ outside: 2, held: 0, short: 0, far: { sentToFactory: false } });
          // Far and not approved yet: no room taken.
          expect((await divisionSchedule(prisma, divisionId, today))!.queue).toHaveLength(0);

          await decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: true });
          const s = (await divisionSchedule(prisma, divisionId, today))!;
          expect(s.queue.map((q) => q.sets).sort()).toEqual([0.6, 2]);
          // Owner 2026-12-21: it waits for its start day (customer's day − 3 warehouse days − lead days,
          // 0 in tests) instead of taking today's room, so it isn't in the warehouse weeks early.
          expect(s.queue.every((q) => q.notBefore === addDays(today, 27))).toBe(true);
          // Owner 2026-12-22: the start day is full (2 a day here), so the second line is pulled to
          // the day before instead of being pushed after it.
          // (Which of the two lines moves depends on their order in the queue.)
          expect(s.queue.every((q) => q.startDay === addDays(today, 26) || q.startDay === addDays(today, 27))).toBe(true);
          expect(s.queue.some((q) => q.startDay === addDays(today, 27))).toBe(true);
          expect(s.days.some((d) => d.day === today)).toBe(false);
          expect(s.queue.map((q) => q.model)).toContainEqual(expect.stringContaining("كومود × 2، تسريحة × 1"));
          expect(s.queue.every((q) => q.outside && q.contractNumber === c.contractNumber)).toBe(true);
          const notes = await prisma.notification.findMany({ where: { userId: factory.id, type: "contract.outside_made" } });
          expect(notes.some((n) => n.titleAr.includes(c.contractNumber))).toBe(true);

          // Another division's manager can't touch it; the factory manager finishes it.
          const items = await prisma.contractOutsideItem.findMany({ where: { contractId: c.contractId }, orderBy: { isPiece: "asc" } });
          await expect(finishOutside(uphFactory, { requestId: rid(), itemId: items[0]!.id })).rejects.toThrow();
          await expect(finishOutside(sales, { requestId: rid(), itemId: items[0]!.id })).rejects.toThrow();
          await finishOutside(factory, { requestId: rid(), itemId: items[0]!.id });
          const after = (await divisionSchedule(prisma, divisionId, today))!;
          expect(after.queue.map((q) => q.sets)).toEqual([0.6]);
          expect(after.doneToday).toBe(2);
          await expect(finishOutside(factory, { requestId: rid(), itemId: items[0]!.id })).rejects.toThrow(/خلص/);

          // Outside lines only: closes on its day once the factory is done (date moved back for the test).
          await finishOutside(factory, { requestId: rid(), itemId: items[1]!.id });
          await prisma.contract.update({ where: { id: c.contractId }, data: { promisedDeliveryDate: dayDate(today) } });
          // Not before the warehouse recorded both lines arrived.
          await outsideOnlyCloseSweep();
          expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("OPEN");
          for (const it of items) await markOutsideArrived(wh, { requestId: rid(), itemId: it.id });
          expect(await outsideOnlyCloseSweep()).toBeGreaterThanOrEqual(1);
          expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");
        }),
      ),
    ));

  it("an outside-only contract waits for the factory before it closes, and is neither short nor ready", () =>
    withQueue(async () => {
      const c = await createContractRequest(bm, {
        requestId: rid(), contractNumber: number("OUT"), customerName: "هدى", customerPhone: phone, promisedDeliveryDate: inDays(3),
        lines: [], outside: [made()],
      });
      // Near contract: takes room at once.
      expect((await divisionSchedule(prisma, divisionId))!.queue.some((q) => q.contractNumber === c.contractNumber)).toBe(true);
      await prisma.contract.update({ where: { id: c.contractId }, data: { promisedDeliveryDate: dayDate(cairoToday()) } });
      await outsideOnlyCloseSweep();
      expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("OPEN");
      const views = await contractViews(bm);
      expect(views.ids.short).not.toContain(c.contractId);
      expect(views.ids.ready).not.toContain(c.contractId);

      // Cancelling the contract frees the factory room.
      await cancelContract(bm, { requestId: rid(), contractId: c.contractId, reason: "العميل لغى" });
      expect((await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } })).status).toBe("CANCELLED");
      expect((await divisionSchedule(prisma, divisionId))!.queue.some((q) => q.contractNumber === c.contractNumber)).toBe(false);
    }));

  it("an outside-only contract is closed by hand («اتسلّم للعميل») once the factory finished it", () =>
    withQueue(async () => {
      const c = await createContractRequest(bm, {
        requestId: rid(), contractNumber: number("OUT"), customerName: "سها", customerPhone: phone, promisedDeliveryDate: inDays(5),
        lines: [], outside: [made()],
      });
      const m = (await contractMilestones(prisma, [c.contractId])).get(c.contractId)!;
      expect(m.factory).toMatchObject({ none: true, outside: true });
      await expect(handOverOutside(wh, { requestId: rid(), contractId: c.contractId })).rejects.toThrow(/ما وصلش المخزن/);
      const item = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } });
      await finishOutside(factory, { requestId: rid(), itemId: item.id });
      // Finished, on its way: the warehouse lists it and records it arrived.
      await expect(handOverOutside(wh, { requestId: rid(), contractId: c.contractId })).rejects.toThrow(/ما وصلش المخزن/);
      expect((await outsideOnTheWay(wh)).find((o) => o.id === item.id)).toMatchObject({ finished: true, from: "المصنع" });
      await expect(markOutsideArrived(sales, { requestId: rid(), itemId: item.id })).rejects.toThrow();
      await markOutsideArrived(wh, { requestId: rid(), itemId: item.id });
      await expect(markOutsideArrived(wh, { requestId: rid(), itemId: item.id })).rejects.toThrow(/قبل كده/);
      expect((await outsideOnTheWay(wh)).some((o) => o.id === item.id)).toBe(false);
      await expect(handOverOutside(sales, { requestId: rid(), contractId: c.contractId })).rejects.toThrow();
      const otherBm = await makeUser("BRANCH_MANAGER", "HLW");
      await expect(handOverOutside(otherBm, { requestId: rid(), contractId: c.contractId })).rejects.toThrow(/مش في فرعك/);
      await handOverOutside(wh, { requestId: rid(), contractId: c.contractId });
      expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");
      expect(await prisma.notification.count({ where: { userId: bm.id, type: "contract.delivered", titleAr: { contains: c.contractNumber } } })).toBe(1);
      expect((await prisma.contractOutsideItem.findUniqueOrThrow({ where: { id: item.id } })).handedOverAt).not.toBeNull();

      // A contract with standard pieces is handed over from «سلّم للعميل» only.
      const v = await makeVariant([["سرير", 1]]);
      const c2 = await createContractRequest(bm, {
        requestId: rid(), contractNumber: number("OUT"), customerName: "سها", customerPhone: phone, promisedDeliveryDate: inDays(5),
        lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }], outside: [made()],
      });
      await expect(handOverOutside(bm, { requestId: rid(), contractId: c2.contractId })).rejects.toThrow(/قطع استاندر/);
    }));

  it("upholstery: counts in the supplier's week once ordered, until «المورد بعته»", () =>
    withSetting("suppliers", ["مورد التجربة"], () =>
      withSetting("supplierWeeklySets", { "مورد التجربة": 6 }, async () => {
        const c = await createContractRequest(bm, {
          requestId: rid(), contractNumber: number("OUT"), customerName: "سارة", customerPhone: phone, promisedDeliveryDate: inDays(5),
          lines: [], outside: [made({ categoryId: uphCategoryId, note: "انتريه لون زيتي", qty: 3 })],
        });
        const item = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } });
        expect(item.divisionId).toBe((await prisma.factoryDivision.findUniqueOrThrow({ where: { code: "UPH" } })).id);
        await expect(finishOutside(uphFactory, { requestId: rid(), itemId: item.id })).rejects.toThrow(/اطلبه من المورد/);
        await expect(orderOutsideFromSupplier(uphFactory, { requestId: rid(), itemId: item.id, supplier: "حد تاني" })).rejects.toThrow(/مش في القايمة/);
        await orderOutsideFromSupplier(uphFactory, { requestId: rid(), itemId: item.id, supplier: "مورد التجربة" });
        const load = (await supplierLoads(prisma)).loads.find((l) => l.supplier === "مورد التجربة")!;
        expect(load).toMatchObject({ atSupplier: 3, requests: 1 });
        await finishOutside(uphFactory, { requestId: rid(), itemId: item.id });
        expect((await supplierLoads(prisma)).loads.find((l) => l.supplier === "مورد التجربة")!.atSupplier).toBe(0);
      }),
    ));
});

describe("«من المعرض – خارج السيستم» lines (DECISIONS 119)", () => {
  it("tells the other showroom's manager, needs no factory room, and is handed over with the contract", async () => {
    const otherBm = await makeUser("BRANCH_MANAGER", "HLW");
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    const c = await createContractRequest(bm, {
      requestId: rid(), contractNumber: number("DSP"), customerName: "ليلى", customerPhone: phone, promisedDeliveryDate: inDays(2),
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
      outside: [{ kind: "DISPLAY", categoryId, qty: 1, note: "ترابيزة رخام معروضة", displayLocationId: (await loc("HLW")).id }],
    });
    const n = await prisma.notification.findFirst({ where: { userId: otherBm.id, type: "contract.outside_display" } });
    expect(n?.bodyAr).toContain(c.contractNumber);
    const item = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } });
    expect(item).toMatchObject({ kind: "DISPLAY", divisionId: null, status: "OPEN" });
    await expect(finishOutside(factory, { requestId: rid(), itemId: item.id })).rejects.toThrow(/مش تصنيع/);

    // DECISIONS 126: another showroom's floor waits for the company manager first.
    await decideOutsideDisplay(await makeUser("CEO"), { requestId: rid(), itemId: item.id, approve: true });
    // The last delivery needs the outside line ticked «اتسلّم» too.
    const { deliveryPlan, deliverContract } = await import("@/domain/contracts/delivery");
    const plan = await deliveryPlan(prisma, wh, c.contractId);
    expect(plan.outside.map((o) => o.id)).toEqual([item.id]);
    await expect(deliverContract(wh, { requestId: rid(), contractId: c.contractId, unitIds: plan.units.map((u) => u.unitId) })).rejects.toThrow(/خارج السيستم كمان/);
    const r = await deliverAll(wh, c.contractId);
    expect(r.contractDelivered).toBe(true);
    expect((await prisma.contractOutsideItem.findUniqueOrThrow({ where: { id: item.id } })).handedOverAt).not.toBeNull();
    expect((await prisma.contractOutsideItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("DONE");
  });
});

describe("a contract with «تصنيع» is ready only once it arrived (owner 2026-12-21)", () => {
  it("standard reserved + «تصنيع» not in the warehouse → not ready, no delivery; «وصل المخزن» makes it ready", () =>
    withQueue(async () => {
      const v = await makeVariant([["سرير", 1]]);
      await addUnits(v.skus["سرير"]!.id, "WH1", 1);
      const c = await createContractRequest(bm, {
        requestId: rid(), contractNumber: number("RDY"), customerName: "نادية", customerPhone: phone, promisedDeliveryDate: inDays(5),
        lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }], outside: [made()],
      });
      const { decideReservation } = await import("@/domain/contracts/service");
      for (const r of await prisma.reservation.findMany({ where: { contractId: c.contractId, status: "PENDING" } })) {
        await decideReservation(bm, { requestId: rid(), reservationId: r.id, approve: true });
      }
      let st = (await contractState(prisma, c.contractId))!;
      expect(st.owed).toBe(1);
      expect(st.reserved).toBe(1);
      expect(st.outsideWaiting).toBe(1);
      expect(st.ready).toBe(false);
      expect(st.waits.join(" ")).toContain("التصنيع الخاص يخلص");
      const { deliveryPlan } = await import("@/domain/contracts/delivery");
      await expect(deliveryPlan(prisma, wh, c.contractId)).rejects.toThrow();

      const item = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId } });
      await finishOutside(factory, { requestId: rid(), itemId: item.id });
      st = (await contractState(prisma, c.contractId))!;
      expect(st.ready).toBe(false);
      expect(st.waits.join(" ")).toContain("مستني يوصل المخزن");

      await markOutsideArrived(wh, { requestId: rid(), itemId: item.id });
      st = (await contractState(prisma, c.contractId))!;
      expect(st.ready).toBe(true);
      expect(await prisma.notification.count({ where: { type: "contract.ready", titleAr: { contains: c.contractNumber } } })).toBeGreaterThan(0);
      const r = await deliverAll(wh, c.contractId);
      expect(r.contractDelivered).toBe(true);
      expect((await prisma.contractOutsideItem.findUniqueOrThrow({ where: { id: item.id } })).handedOverAt).not.toBeNull();
    }));

  it("far upholstery requests show the day to order from the supplier", () =>
    withSetting("farContractDays", 10, () =>
      withSetting("leadDaysUph", 10, async () => {
        const uph = await prisma.factoryDivision.findUniqueOrThrow({ where: { code: "UPH" } });
        const v = await makeVariant([["كنبة 3", 1]], "انتريهات");
        const c = await createContractRequest(sales, {
          requestId: rid(), contractNumber: number("FAR"), customerName: "رامي", customerPhone: phone, promisedDeliveryDate: inDays(40),
          lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
        });
        await decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: true });
        const row = (await factorySheet(uphFactory, uph.id)).find((r) => r.contractNumber === c.contractNumber);
        expect(row?.startOn).toBe(addDays(cairoToday(), 40 - 3 - 10));
      }),
    ));
});
