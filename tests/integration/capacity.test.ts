import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { advanceProduction, createProductionRequest } from "@/domain/production/service";
import { moveInQueue } from "@/domain/production/queue";
import { divisionSchedule, finishIfAdded, requestPlan } from "@/domain/factory/capacity";
import { previewContract } from "@/domain/contracts/service";
import { addDays } from "@/domain/contracts/dates";
import { saveSettings } from "@/domain/admin/service";
import { getSettings } from "@/domain/core/settings";
import { inDays, makeUser, makeVariant, rid, withSetting } from "../helpers/fixtures";

/**
 * Owner 2026-12-18: the wood factory makes at most 10 sets a day. A test division (its own
 * category) keeps these requests away from the other files' requests.
 */
let bm: Actor, sales: Actor, factory: Actor, otherFactory: Actor, ceo: Actor, admin: Actor;
let divisionId: string;
let category: string;
const CODE = "TCAP";
const today = inDays(0);

beforeAll(async () => {
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  sales = await makeUser("SALES", "MAD");
  factory = await makeUser("FACTORY_MANAGER");
  otherFactory = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  ceo = await makeUser("CEO");
  admin = await makeUser("ADMIN");
  const div = await prisma.factoryDivision.upsert({ where: { code: CODE }, create: { code: CODE, nameAr: "قسم تجربة الطاقة", sort: 9 }, update: {} });
  divisionId = div.id;
  category = `تجربة الطاقة ${Date.now()}`;
  await prisma.category.create({ data: { nameAr: category, divisionId } });
});

/** Settings for the test division: `cap` sets a day, no day off (plans don't depend on the weekday). */
const withCap = <T>(cap: number, fn: () => Promise<T>) =>
  withSetting("factoryDailySets", { UPH: 0, WOOD: 10, [CODE]: cap }, () => withSetting("factoryOffDays", [], fn));

async function stockRequest(v: Awaited<ReturnType<typeof makeVariant>>, lines: [string, number][], urgent = false) {
  return createProductionRequest(bm, {
    requestId: rid(),
    purpose: "STOCK",
    variantId: v.variant.id,
    destinationLocationId: (await prisma.location.findUniqueOrThrow({ where: { code: "WH1" } })).id,
    urgent,
    lines: lines.map(([name, qty]) => ({ pieceSkuId: v.skus[name]!.id, qty })),
  });
}

describe("daily capacity queue", () => {
  it("no limit → no schedule", async () => {
    await withCap(0, async () => {
      expect(await divisionSchedule(prisma, divisionId)).toBeNull();
    });
  });

  it("counts pieces as parts of a set (pouf = 0), fills days and spills over", async () => {
    await withCap(2, async () => {
      // Set: bed, wardrobe, 2 nightstands (4 made pieces) + pouf.
      const v = await makeVariant([["سرير", 1], ["دولاب", 1], ["كومود", 2], ["بوف", 1]], category);
      const a = await stockRequest(v, [["سرير", 1], ["دولاب", 1], ["كومود", 2], ["بوف", 1]]); // 1 set
      const b = await stockRequest(v, [["كومود", 2], ["بوف", 4]]); // 0.5
      const c = await stockRequest(v, [["سرير", 3], ["دولاب", 3]]); // 1.5 → 0.5 today, 1 tomorrow
      const d = await stockRequest(v, [["بوف", 2]]); // 0: bought in
      const s = (await divisionSchedule(prisma, divisionId, today))!;
      expect(s.capacity).toBe(2);
      const byId = new Map(s.queue.map((q) => [q.id, q]));
      expect(s.queue.map((q) => q.id)).toEqual([a.id, b.id, c.id, d.id]);
      expect(byId.get(a.id)).toMatchObject({ sets: 1, startDay: today, endDay: today });
      expect(byId.get(b.id)).toMatchObject({ sets: 0.5, endDay: today });
      expect(byId.get(c.id)).toMatchObject({ sets: 1.5, startDay: today, endDay: addDays(today, 1) });
      expect(byId.get(d.id)!.sets).toBe(0);
      expect(s.days.map((x) => [x.day, x.sets])).toEqual([[today, 2], [addDays(today, 1), 1]]);

      // An urgent request jumps the waiting ones (but not work already started).
      await advanceProduction(factory, { requestId: rid(), productionRequestId: c.id, to: "IN_PROGRESS", expectedReadyDate: addDays(today, 1) });
      const u = await stockRequest(v, [["سرير", 1]], true);
      const s2 = (await divisionSchedule(prisma, divisionId, today))!;
      expect(s2.queue.map((q) => q.id)).toEqual([c.id, u.id, a.id, b.id, d.id]);
      const plan = await requestPlan(prisma, { id: a.id, divisionId, status: "NEW" });
      expect(plan).toMatchObject({ position: 3, total: 5, capacity: 2 });

      // What turned READY today is taken off today's room.
      await advanceProduction(factory, { requestId: rid(), productionRequestId: c.id, to: "READY" });
      const s3 = (await divisionSchedule(prisma, divisionId, today))!;
      expect(s3.doneToday).toBe(1.5);
      expect(s3.queue[0]).toMatchObject({ id: u.id, sets: 0.25, endDay: today });
      expect(s3.queue[1]).toMatchObject({ id: a.id, startDay: today, endDay: addDays(today, 1) });
    });
  });

  it("the factory moves a waiting request up or to the top; audited; rules enforced", async () => {
    await withCap(5, async () => {
      const v = await makeVariant([["سرير", 1], ["دولاب", 1]], category);
      const before = (await divisionSchedule(prisma, divisionId, today))!.queue.filter((q) => q.status === "NEW" && !q.urgent).map((q) => q.id);
      const x = await stockRequest(v, [["سرير", 1]]);
      const y = await stockRequest(v, [["سرير", 1]]);
      const z = await stockRequest(v, [["سرير", 1]]);
      const normal = async () => (await divisionSchedule(prisma, divisionId, today))!.queue.filter((q) => q.status === "NEW" && !q.urgent).map((q) => q.id);
      expect(await normal()).toEqual([...before, x.id, y.id, z.id]);

      expect(await moveInQueue(factory, { requestId: rid(), productionRequestId: z.id, to: "UP" })).toEqual({ place: before.length + 2 });
      expect(await normal()).toEqual([...before, x.id, z.id, y.id]);
      await moveInQueue(ceo, { requestId: rid(), productionRequestId: y.id, to: "TOP" });
      expect(await normal()).toEqual([y.id, ...before, x.id, z.id]);
      // A request made later joins the end.
      const w = await stockRequest(v, [["دولاب", 1]]);
      expect((await normal()).at(-1)).toBe(w.id);

      await expect(moveInQueue(factory, { requestId: rid(), productionRequestId: y.id, to: "UP" })).rejects.toThrow(/أول طلب عادي/);
      await expect(moveInQueue(bm, { requestId: rid(), productionRequestId: z.id, to: "UP" })).rejects.toThrow();
      await expect(moveInQueue(otherFactory, { requestId: rid(), productionRequestId: z.id, to: "UP" })).rejects.toThrow(/القسم التاني/);
      await advanceProduction(factory, { requestId: rid(), productionRequestId: x.id, to: "IN_PROGRESS", expectedReadyDate: today });
      await expect(moveInQueue(factory, { requestId: rid(), productionRequestId: x.id, to: "UP" })).rejects.toThrow(/مستنية بس/);
      const log = await prisma.auditLog.findMany({ where: { action: "production.reorder", entityId: y.id } });
      expect(log).toHaveLength(1);
    });
  });

  it("the contract review shows the earliest delivery and warns when the promised date is too early", async () => {
    await withCap(1, async () => {
      const v = await makeVariant([["سرير", 1], ["دولاب", 1], ["بوف", 1]], category);
      const s = (await divisionSchedule(prisma, divisionId, today))!;
      const settings = await getSettings(prisma);
      const lines = [{ variantId: v.variant.id, kind: "SET" as const, qty: 2 }];
      const early = await previewContract(prisma, sales, { lines, promisedDeliveryDate: inDays(1) });
      expect(early.factory).toHaveLength(1);
      const f = early.factory[0]!;
      expect(f.sets).toBe(2);
      // After everything already in the queue (1 a day, and today is already full), then the warehouse buffer.
      expect(s.doneToday).toBeGreaterThanOrEqual(1);
      expect(f.readyDay).toBe(finishIfAdded(s, 2));
      expect(f.readyDay > s.queue.at(-1)!.endDay).toBe(true);
      expect(f.deliveryDay).toBe(addDays(f.readyDay, settings.productionBufferDays));
      expect(f.tooEarly).toBe(true);
      const late = await previewContract(prisma, sales, { lines, promisedDeliveryDate: addDays(f.deliveryDay, 1) });
      expect(late.factory[0]!.tooEarly).toBe(false);
      // Nothing short (only the pouf) → no factory line.
      const pouf = await previewContract(prisma, sales, { lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["بوف"]!.id, qty: 1 }] });
      expect(pouf.factory).toEqual([]);
    });
  });

  it("ADMIN saves the daily limit and the days off from the settings page", async () => {
    const s = await getSettings(prisma);
    const base = { ...s, contractNumberScope: s.contractNumberScope as "branch" | "company", digits: s.digits as "latin" | "arabic-indic" };
    await withSetting("factoryDailySets", s.factoryDailySets, () =>
      withSetting("factoryOffDays", s.factoryOffDays, async () => {
        await saveSettings(admin, { ...base, factoryDailySets: { UPH: 0, WOOD: 12 }, factoryOffDays: [5, 5, 4] });
        const after = await getSettings(prisma);
        expect(after.factoryDailySets).toEqual({ UPH: 0, WOOD: 12 });
        expect(after.factoryOffDays).toEqual([4, 5]);
        await expect(saveSettings(admin, { ...base, factoryDailySets: { UPH: 0, WOOD: -1 } })).rejects.toThrow();
        await expect(saveSettings(admin, { ...base, factoryOffDays: [0, 1, 2, 3, 4, 5, 6] })).rejects.toThrow();
      }),
    );
  });
});
