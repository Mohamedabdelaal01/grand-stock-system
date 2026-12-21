import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { advanceProduction, createProductionRequest, orderFromSupplier, setProductionSupplier } from "@/domain/production/service";
import { supplierChoices, supplierLoads } from "@/domain/factory/supplier-capacity";
import { inDays, loc, makeUser, makeVariant, rid, withSetting } from "../helpers/fixtures";

/** Owner 2026-12-21 (DECISIONS 117): an upholstery supplier finishes about N sets a week. */
let bm: Actor, factory: Actor;
const W = `ورشة تجربة ${Date.now()}`;
const FREE = `ورشة مفتوحة ${Date.now()}`;

beforeAll(async () => {
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  factory = await makeUser("FACTORY_MANAGER", undefined, "UPH");
});

async function sofaSet() {
  const v = await makeVariant([["كنبة 3", 1], ["فوتيه", 2]], "انتريهات");
  return createProductionRequest(bm, {
    requestId: rid(),
    purpose: "STOCK",
    variantId: v.variant.id,
    destinationLocationId: (await loc("WH1")).id,
    lines: [{ pieceSkuId: v.skus["كنبة 3"]!.id, qty: 1 }, { pieceSkuId: v.skus["فوتيه"]!.id, qty: 2 }],
  });
}

async function order(id: string, supplier: string) {
  await setProductionSupplier(factory, { requestId: rid(), productionRequestId: id, supplier });
  return orderFromSupplier(factory, { requestId: rid(), productionRequestId: id });
}

/** 7 sets a week and no day off = one set a day, so the days don't depend on the weekday. */
const withWeek = <T>(fn: () => Promise<T>) =>
  withSetting("suppliers", ["المصنع", "عهد", "ايوب", W, FREE], () =>
    withSetting("supplierWeeklySets", { [W]: 7 }, () => withSetting("factoryOffDays", [], fn)));

describe("supplier weekly capacity", () => {
  it("each order waits behind what the supplier already has; the lead time is the floor", async () => {
    await withWeek(async () => {
      const a = await sofaSet();
      const b = await sofaSet();
      const c = await sofaSet();
      expect((await order(a.id, W)).expectedReadyDate).toBe(inDays(0));
      expect((await order(b.id, W)).expectedReadyDate).toBe(inDays(1));
      expect((await order(c.id, W)).expectedReadyDate).toBe(inDays(2));

      const { loads } = await supplierLoads(prisma);
      expect(loads.find((l) => l.supplier === W)).toMatchObject({ weekly: 7, atSupplier: 3, requests: 3, clearDay: inDays(2) });

      // The order step shows the day a fourth set would be done there, against the customer's day.
      const d = await sofaSet();
      const pick = await supplierChoices(prisma, d);
      expect(pick.sets).toBe(1);
      expect(pick.choices.find((x) => x.supplier === W)).toMatchObject({ weekly: 7, atSupplier: 3, finish: inDays(3) });
      expect(pick.choices.find((x) => x.supplier === FREE)).toMatchObject({ weekly: 0, finish: null });
      await withSetting("leadDaysUph", 5, async () => {
        expect((await supplierChoices(prisma, d)).choices.find((x) => x.supplier === W)!.finish).toBe(inDays(5));
      });

      // Sent to the warehouse → no longer at the supplier.
      await advanceProduction(factory, { requestId: rid(), productionRequestId: a.id, to: "READY" });
      expect((await supplierLoads(prisma)).loads.find((l) => l.supplier === W)).toMatchObject({ atSupplier: 2, requests: 2 });
    });
  });

  it("a supplier without a limit keeps the lead-time day", async () => {
    await withWeek(async () => {
      const a = await sofaSet();
      expect((await order(a.id, FREE)).expectedReadyDate).toBe(inDays(0));
      const l = (await supplierLoads(prisma)).loads.find((x) => x.supplier === FREE)!;
      expect(l).toMatchObject({ weekly: 0, clearDay: null });
      expect(l.atSupplier).toBeGreaterThanOrEqual(1);
    });
  });
});
