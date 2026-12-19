import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createContractRequest, decideReservation, previewContract, updatePromisedDate } from "@/domain/contracts/service";
import { resolveColorVariants } from "@/domain/catalog/colors";
import { paymentReminderSweep } from "@/domain/contracts/payment-reminder";
import { addDays, cairoToday } from "@/domain/contracts/dates";
import { addUnits, inDays, makeUser, makeVariant, rid } from "../helpers/fixtures";

const phone = "01012345678";
const number = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;

/** Owner's factory days for the whole block; the wood queue is off so other tests don't move dates. */
async function withLeadDays<T>(fn: () => Promise<T>): Promise<T> {
  const set = { leadDaysWoodStandard: 7, leadDaysWoodCustom: 15, leadDaysUph: 10, factoryDailySets: { UPH: 0, WOOD: 0 } };
  const { settings: defaults } = await import("@/config/company");
  const prev = await prisma.appSetting.findMany({ where: { key: { in: Object.keys(set) } } });
  for (const [key, value] of Object.entries(set)) await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(set)) {
      const value = (prev.find((x) => x.key === key)?.value ?? (defaults as Record<string, unknown>)[key]) as never;
      await prisma.appSetting.update({ where: { key }, data: { value } });
    }
  }
}

describe("earliest delivery date (owner 2026-12-19, DECISIONS 101)", () => {
  it("in stock → tomorrow; wood standard 7, wood custom colour 15, upholstery 10; the latest wins and is enforced", () =>
    withLeadDays(async () => {
      const sales = await makeUser("SALES", "NSR");
      const bed = await makeVariant([["سرير", 1], ["دولاب", 1]]);
      const sofa = await makeVariant([["كنبة 3", 1], ["فوتيه", 2]], "انتريهات");
      await addUnits(bed.skus["سرير"]!.id, "WH1", 1);
      await addUnits(bed.skus["دولاب"]!.id, "WH1", 1);
      const today = cairoToday();

      const inStock = await previewContract(prisma, sales, { lines: [{ variantId: bed.variant.id, kind: "SET", qty: 1 }] });
      expect(inStock.earliest).toMatchObject({ day: addDays(today, 1), longest: null });

      const woodShort = await previewContract(prisma, sales, { lines: [{ variantId: bed.variant.id, kind: "SET", qty: 2 }] });
      expect(woodShort.earliest).toMatchObject({ day: addDays(today, 7), longest: { divisionCode: "WOOD", custom: false, days: 7 } });

      const [custom] = await resolveColorVariants(sales, { modelId: bed.model.id, colors: [[{ type: "VEN", code: "W12" }]] });
      // Even with the same colour on a showroom's display, a custom piece is made (and never held).
      await addUnits(custom!.pieces.find((p) => p.name === "سرير")!.id, "WH1", 1);
      const customLines = [{ variantId: custom!.id, kind: "PIECE" as const, pieceSkuId: custom!.pieces.find((p) => p.name === "سرير")!.id, qty: 1 }];
      const customPv = await previewContract(prisma, sales, { lines: customLines });
      expect(customPv.pieces[0]).toMatchObject({ custom: true, willHold: 0, short: 1 });
      expect(customPv.earliest).toMatchObject({ day: addDays(today, 15), longest: { custom: true, days: 15 } });

      const mixed = [{ variantId: bed.variant.id, kind: "SET" as const, qty: 1 }, { variantId: sofa.variant.id, kind: "SET" as const, qty: 1 }];
      const mixedPv = await previewContract(prisma, sales, { lines: mixed });
      expect(mixedPv.earliest).toMatchObject({ day: addDays(today, 10), longest: { divisionCode: "UPH", days: 10 } });

      const base = { customerName: "أحمد", customerPhone: phone, lines: mixed };
      await expect(createContractRequest(sales, { ...base, requestId: rid(), contractNumber: number("ER"), promisedDeliveryDate: addDays(today, 9) })).rejects.toThrow(/أقرب ميعاد تسليم متاح/);
      const ok = await createContractRequest(sales, { ...base, requestId: rid(), contractNumber: number("ER"), promisedDeliveryDate: addDays(today, 12) });
      expect(ok.held).toBe(2);

      // The custom piece in the warehouse is left alone on submit.
      const c = await createContractRequest(sales, { customerName: "منى", customerPhone: phone, lines: customLines, requestId: rid(), contractNumber: number("CU"), promisedDeliveryDate: addDays(today, 15) });
      expect(c).toMatchObject({ held: 0, short: 1 });
      await expect(
        previewContract(prisma, sales, { lines: [{ ...customLines[0]!, fromDisplay: true }] }),
      ).rejects.toThrow(/لون خاص/);
    }));

  it("reminds the salesperson once, N days before delivery, to collect 100%; a new date reminds again", async () => {
    const sales = await makeUser("SALES", "ALX");
    const manager = await makeUser("BRANCH_MANAGER", "ALX");
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    const c = await createContractRequest(sales, {
      requestId: rid(), contractNumber: number("PAY"), customerName: "سارة", customerPhone: phone, promisedDeliveryDate: inDays(4),
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const later = await createContractRequest(sales, {
      requestId: rid(), contractNumber: number("PAY"), customerName: "هدى", customerPhone: phone, promisedDeliveryDate: inDays(20),
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    if (c.reservationId) await decideReservation(manager, { requestId: rid(), reservationId: c.reservationId, approve: true });
    const notes = () => prisma.notification.findMany({ where: { userId: sales.id, type: "contract.payment_due" } });

    expect((await paymentReminderSweep()).reminded).toBeGreaterThanOrEqual(1);
    const first = await notes();
    expect(first).toHaveLength(1);
    expect(first[0]!.titleAr).toMatch(/حصّل 100%/);
    expect(first[0]!.link).toBe(`/contracts/${c.contractId}`);
    await paymentReminderSweep();
    expect(await notes()).toHaveLength(1);
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: later.contractId } })).paymentRemindedAt).toBeNull();

    await updatePromisedDate(manager, { requestId: rid(), contractId: c.contractId, date: inDays(3), reason: "العميل طلب يقدّم" });
    await paymentReminderSweep();
    expect(await notes()).toHaveLength(2);
  });
});
