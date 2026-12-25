import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { editContract } from "@/domain/contracts/edit";
import { farReserveSweep } from "@/domain/contracts/far";
import { editableOutsideItems, finishOutside, markOutsideArrived, orderOutsideFromSupplier } from "@/domain/contracts/outside";
import { contractState } from "@/domain/contracts/readiness";
import { changeDateFromOutside, orderFromSupplier, setProductionSupplier } from "@/domain/production/service";
import { supplierFollowUp, supplierFollowUpSweep } from "@/domain/production/supplier-follow-up";
import { reportDoc } from "@/domain/reports";
import type { ReportTable } from "@/domain/reports/doc";
import { addDays, cairoToday } from "@/domain/contracts/dates";
import { addUnits, inDays, loc, makeUser, makeVariant, reqStatus, rid, withSetting } from "../helpers/fixtures";

/**
 * Owner 2026-12-22 (gap review, "اعمل اللي تشوفه صح"): what DECISIONS 111, 112, 115 and 113 do for
 * standard requests now also covers the «تصنيع» lines of DECISIONS 119 — the supplier follow-up
 * list and its daily line, moving the customer's date from it, the suppliers report, the alert on
 * the warehouse day, and the contract edit.
 */
const phone = "01012345678";
const number = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
const SUPPLIER = "مورد المتابعة";
let sales: Actor, bm: Actor, otherBm: Actor, wh: Actor, uph: Actor, wood: Actor, ceo: Actor;
let uphCategoryId: string, woodCategoryId: string;

beforeAll(async () => {
  sales = await makeUser("SALES", "HLW");
  bm = await makeUser("BRANCH_MANAGER", "HLW");
  otherBm = await makeUser("BRANCH_MANAGER", "FSL");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  ceo = await makeUser("CEO");
  uphCategoryId = (await prisma.category.findFirstOrThrow({ where: { nameAr: "انتريهات" } })).id;
  woodCategoryId = (await prisma.category.findFirstOrThrow({ where: { nameAr: "غرف سفرة" } })).id;
});

/** The owner's numbers: far after 10 days, reserve 3 before, upholstery takes the supplier 10. */
const live = <T>(fn: () => Promise<T>) =>
  withSetting("farContractDays", 10, () =>
    withSetting("farReserveDays", 3, () => withSetting("leadDaysUph", 10, () => withSetting("suppliers", [SUPPLIER, "المصنع"], () => withSetting("supplierFollowUpDays", 3, fn)))),
  );

const made = (categoryId: string, note = "انتريه مودرن لون زيتي") => ({ kind: "MADE" as const, categoryId, isPiece: false, qty: 1, pieces: [] as { name: string; qty: number }[], note });
const notes = (userId: string, type: string) => prisma.notification.findMany({ where: { userId, type }, orderBy: { createdAt: "asc" } });
const setDay = (contractId: string, day: string) =>
  prisma.contract.update({ where: { id: contractId }, data: { promisedDeliveryDate: new Date(`${day}T00:00:00Z`), reserveFrom: new Date(`${addDays(day, -3)}T00:00:00Z`) } });

/** A far contract registered by the branch manager (so the factory has it at once). */
async function farContract(opts: { days?: number; outside?: ReturnType<typeof made>[]; lines?: { variantId: string; kind: "SET"; qty: number }[]; prefix?: string } = {}) {
  const res = await createContractRequest(bm, {
    requestId: rid(),
    contractNumber: number(opts.prefix ?? "OFU"),
    customerName: "عميل المتابعة",
    customerPhone: phone,
    promisedDeliveryDate: inDays(opts.days ?? 40),
    lines: opts.lines ?? [],
    outside: opts.outside ?? [made(uphCategoryId)],
  });
  const items = await prisma.contractOutsideItem.findMany({ where: { contractId: res.contractId }, orderBy: { createdAt: "asc" } });
  return { ...res, items };
}

describe("«تابع مع المورد» covers upholstery «تصنيع» lines", () => {
  it("lists the line from its order day, as sent after «المورد بعته», until the warehouse records it arrived", () =>
    live(async () => {
      const c = await farContract({ days: 40 });
      const item = c.items[0]!;
      const mine = async (a: Actor) => (await supplierFollowUp(a)).rows.filter((r) => r.id === item.id);

      // 40 days out: its day to be ordered (40 − 3 − 10 = 27 days from now) has not come.
      expect(await mine(uph)).toHaveLength(0);

      // The order day came: listed as «اطلبه من المورد النهارده», although the customer is 13 days away.
      await setDay(c.contractId, inDays(13));
      expect((await mine(uph))[0]).toMatchObject({ kind: "OUTSIDE", why: "ORDER_DAY", orderOn: cairoToday(), orderedDay: null, daysLeft: 13, contractNumber: c.contractNumber, pieces: "طقم × 1" });
      expect(await mine(wood)).toHaveLength(0);

      // Ordered and still far from the customer: nothing to call about yet.
      await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: item.id, supplier: SUPPLIER });
      expect(await mine(uph)).toHaveLength(0);

      // Three days before the customer's day it is on the list like a standard request.
      await setDay(c.contractId, inDays(3));
      expect((await mine(uph))[0]).toMatchObject({ kind: "OUTSIDE", why: "CUSTOMER", supplier: SUPPLIER, orderedDay: cairoToday(), sent: false, daysLeft: 3 });

      await finishOutside(uph, { requestId: rid(), itemId: item.id });
      expect((await mine(uph))[0]).toMatchObject({ sent: true });
      await markOutsideArrived(wh, { requestId: rid(), itemId: item.id });
      expect(await mine(uph)).toHaveLength(0);
    }));

  it("the daily line counts them, and names what must be ordered today", () =>
    live(async () => {
      const c = await farContract({ days: 13, prefix: "OFS" });
      const uph2 = await makeUser("FACTORY_MANAGER", undefined, "UPH");
      const today = cairoToday();
      await supplierFollowUpSweep(new Date(`${today}T10:00:00Z`));
      const [n] = await notes(uph2.id, "production.supplier_follow_up");
      expect(n).toBeTruthy();
      expect(`${n!.titleAr} ${n!.bodyAr}`).toMatch(/جه يوم طلبهم من المورد/);
      expect(c.items).toHaveLength(1);
    }));

  it("a standard request opens on its order day and again before the supplier's own day", () =>
    live(async () => {
      const v = await makeVariant([["كنبة 3", 1]], "انتريهات");
      const c = await farContract({ days: 13, outside: [], lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }], prefix: "OFR" });
      const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: c.contractId } });
      const mine = async () => (await supplierFollowUp(uph)).rows.filter((r) => r.id === pr.id);
      expect((await mine())[0]).toMatchObject({ kind: "REQUEST", why: "ORDER_DAY", orderOn: cairoToday(), daysLeft: 13 });

      await setProductionSupplier(uph, { requestId: rid(), productionRequestId: pr.id, supplier: SUPPLIER });
      await orderFromSupplier(uph, { requestId: rid(), productionRequestId: pr.id });
      // Expected today + 10: the customer is 13 days away, the supplier's day 10 → not yet.
      expect(await mine()).toHaveLength(0);
      // The supplier's day is 2 days away: follow up now, before he is late.
      await prisma.productionRequest.update({ where: { id: pr.id }, data: { expectedReadyDate: new Date(`${inDays(2)}T00:00:00Z`) } });
      expect((await mine())[0]).toMatchObject({ why: "SUPPLIER_DAY", expected: inDays(2), daysLeft: 13 });
    }));

  it("«غيّر ميعاد التسليم» from a «تصنيع» card moves the contract's date and tells the branch, sales and the divisions still owing", () =>
    live(async () => {
      const c = await createContractRequest(sales, {
        requestId: rid(), contractNumber: number("OFD"), customerName: "عميل الميعاد", customerPhone: phone, promisedDeliveryDate: inDays(40),
        lines: [], outside: [made(uphCategoryId), made(woodCategoryId, "سفرة لون خاص")],
      });
      const { decideFarContract } = await import("@/domain/contracts/far");
      await decideFarContract(bm, { requestId: rid(), contractId: c.contractId, approve: true });
      const [sofa] = await prisma.contractOutsideItem.findMany({ where: { contractId: c.contractId, categoryId: uphCategoryId } });
      const [dining] = await prisma.contractOutsideItem.findMany({ where: { contractId: c.contractId, categoryId: woodCategoryId } });
      const move = (a: Actor, itemId: string, date = inDays(45), reason = "المورد مستني القماش") => changeDateFromOutside(a, { requestId: rid(), itemId, date, reason });

      await expect(move(bm, sofa!.id)).rejects.toThrow();
      await expect(move(wood, sofa!.id)).rejects.toThrow();
      await expect(move(uph, dining!.id)).rejects.toThrow();
      await expect(move(uph, sofa!.id, inDays(45), "x")).rejects.toThrow();

      const woodBefore = (await notes(wood.id, "contract.promised_date")).length;
      await move(uph, sofa!.id);
      const after = await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } });
      expect(after.promisedDeliveryDate!.toISOString().slice(0, 10)).toBe(inDays(45));
      expect(after.reserveFrom!.toISOString().slice(0, 10)).toBe(inDays(42));
      expect((await notes(bm.id, "contract.promised_date")).at(-1)?.titleAr).toContain("كلّم العميل");
      expect((await notes(sales.id, "contract.promised_date")).at(-1)?.bodyAr).toContain("المورد مستني القماش");
      // The wood division still owes the custom dining room: it hears of the new date.
      expect((await notes(wood.id, "contract.promised_date")).length).toBe(woodBefore + 1);

      // Once in the warehouse there is nothing to move a date for.
      await markOutsideArrived(wh, { requestId: rid(), itemId: sofa!.id });
      await expect(move(uph, sofa!.id, inDays(50))).rejects.toThrow(/وصل المخزن/);
    }));

  it("«خلصت» no longer invites the branch to bring the date forward", () =>
    live(async () => {
      const c = await farContract({ days: 40, prefix: "OFE" });
      await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: c.items[0]!.id, supplier: SUPPLIER });
      await finishOutside(uph, { requestId: rid(), itemId: c.items[0]!.id });
      const n = (await notes(bm.id, "contract.outside_done")).at(-1)!;
      expect(n.titleAr).toContain(c.contractNumber);
      expect(n.bodyAr).not.toMatch(/يقدّم الميعاد/);
      expect(n.bodyAr).toMatch(/يسجّل إنه وصل/);
    }));
});

describe("the suppliers report counts «تصنيع» lines for their supplier", () => {
  it("ordered, sent and received, late against the customer's day", () =>
    live(async () => {
      const supplier = `مورد تقرير ${Date.now()}`;
      await withSetting("suppliers", [supplier, "المصنع"], async () => {
        const a = await farContract({ days: 40, prefix: "OFP" });
        const b = await farContract({ days: 40, prefix: "OFP" });
        await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: a.items[0]!.id, supplier });
        await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: b.items[0]!.id, supplier });
        await finishOutside(uph, { requestId: rid(), itemId: b.items[0]!.id });
        // The first is still at the supplier and its customer's day passed.
        await setDay(a.contractId, inDays(-1));

        const table = (d: Awaited<ReturnType<typeof reportDoc>>) => (d.sections[0]?.items[0] ?? { rows: [] }) as ReportTable;
        const doc = await reportDoc(ceo, "suppliers", { supplier });
        expect(table(doc).rows.find((r) => r.cells.s === supplier)!.cells).toMatchObject({ n: 2, o: 1, ol: 1, d: 1, dl: 0 });
        const list = await reportDoc(ceo, "suppliers", { supplier, view: "list" });
        expect(table(list).rows).toHaveLength(2);
        expect(table(list).rows.every((r) => r.href === "/factory#outside" && r.cells.code === "تصنيع خاص")).toBe(true);
        expect(table(list).rows.map((r) => r.cells.c)).toEqual(expect.arrayContaining([a.contractNumber, b.contractNumber]));
      });
    }));
});

describe("the alert on the warehouse day names everything not in the warehouse", () => {
  it("one alert: the standard pieces nobody has and each «تصنيع» line, where it stands; the factory hears too", () =>
    live(async () => {
      const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
      const c = await farContract({
        days: 15,
        prefix: "OFA",
        lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
        outside: [made(uphCategoryId), made(woodCategoryId, "سفرة لون خاص")],
      });
      const sofa = c.items.find((i) => i.categoryId === uphCategoryId)!;
      await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: sofa.id, supplier: SUPPLIER });
      const toUph = async () => (await notes(uph.id, "contract.far_short")).filter((x) => x.titleAr.includes(c.contractNumber));

      await farReserveSweep(new Date(Date.now() + 13 * 86_400_000));
      const n = (await notes(bm.id, "contract.far_short")).find((x) => x.titleAr.includes(c.contractNumber))!;
      expect(n.titleAr).toContain("ناقصه 1 قطعة");
      expect(n.bodyAr).toMatch(/انتريهات تصنيع \(لسه عند مورد المتابعة\)/);
      expect(n.bodyAr).toMatch(/غرف سفرة تصنيع \(لسه في المصنع\)/);
      expect((await notes(wh.id, "contract.far_short")).some((x) => x.titleAr.includes(c.contractNumber))).toBe(true);
      expect((await notes(ceo.id, "contract.far_short")).some((x) => x.titleAr.includes(c.contractNumber))).toBe(true);
      expect(await toUph()).toHaveLength(1);
      expect((await toUph())[0]).toMatchObject({ link: "/factory#outside" });
      // Each division hears of its own line only.
      expect((await toUph())[0]!.bodyAr).not.toMatch(/غرف سفرة/);
      expect((await notes(wood.id, "contract.far_short")).filter((x) => x.titleAr.includes(c.contractNumber))[0]?.bodyAr).toMatch(/غرف سفرة تصنيع/);
      // Once per contract.
      await farReserveSweep(new Date(Date.now() + 13 * 86_400_000));
      expect(await toUph()).toHaveLength(1);
    }));

  it("says so when only the «تصنيع» is missing, and nothing when it all arrived", () =>
    live(async () => {
      const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
      await addUnits(v.skus["ترابيزة سفرة"]!.id, "WH1", 2);
      const lines = [{ variantId: v.variant.id, kind: "SET" as const, qty: 1 }];
      const late = await farContract({ days: 15, prefix: "OFB", lines });
      const fine = await farContract({ days: 15, prefix: "OFB", lines });
      await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: fine.items[0]!.id, supplier: SUPPLIER });
      await markOutsideArrived(wh, { requestId: rid(), itemId: fine.items[0]!.id });

      await farReserveSweep(new Date(Date.now() + 13 * 86_400_000));
      const short = await notes(bm.id, "contract.far_short");
      const mine = short.filter((x) => x.titleAr.includes(late.contractNumber));
      expect(mine).toHaveLength(1);
      expect(mine[0]!.titleAr).toMatch(/التصنيع الخاص لسه ما وصلش المخزن/);
      expect(mine[0]!.bodyAr).toMatch(/انتريهات تصنيع \(لسه ما اتطلبش من المورد\)/);
      expect(short.some((x) => x.titleAr.includes(fine.contractNumber))).toBe(false);
      // Everything of the second contract is in: the standard piece was reserved from stock.
      expect((await contractState(prisma, fine.contractId))?.ready).toBe(true);
    }));
});

describe("«عدّل العقد» takes outside lines off and adds them", () => {
  const base = (contractId: string) => ({ contractId, customerName: "عميل المتابعة", customerPhone: phone });

  it("takes a «تصنيع» line off before it is ordered: cancelled, the factory is told", () =>
    live(async () => {
      const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
      const c = await farContract({ days: 40, prefix: "OFX", lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }], outside: [made(uphCategoryId), made(woodCategoryId, "سفرة لون خاص")] });
      const sofa = c.items.find((i) => i.categoryId === uphCategoryId)!;
      expect((await editableOutsideItems(c.contractId)).map((o) => o.id).sort()).toEqual(c.items.map((i) => i.id).sort());

      await expect(editContract(bm, { requestId: rid(), ...base(c.contractId), outsideRemovals: [sofa.id] })).rejects.toThrow(/سبب التعديل/);
      await expect(editContract(otherBm, { requestId: rid(), ...base(c.contractId), outsideRemovals: [sofa.id], reason: "العميل لغى الانتريه" })).rejects.toThrow();
      const uphBefore = (await notes(uph.id, "contract.outside_cancelled")).length;
      const res = await editContract(bm, { requestId: rid(), ...base(c.contractId), outsideRemovals: [sofa.id], reason: "العميل لغى الانتريه" });
      expect(res).toMatchObject({ outsideRemoved: 1, outsideAdded: 0 });
      expect((await prisma.contractOutsideItem.findUniqueOrThrow({ where: { id: sofa.id } })).status).toBe("CANCELLED");
      expect((await notes(uph.id, "contract.outside_cancelled")).length).toBe(uphBefore + 1);
      expect((await contractState(prisma, c.contractId))?.outsideWaiting).toBe(1);
      const change = await prisma.contractChange.findFirstOrThrow({ where: { contractId: c.contractId }, orderBy: { createdAt: "desc" } });
      expect(change.summary).toMatch(/شال: انتريهات تصنيع/);
      // Taking the same line off twice is refused; so is one of another contract.
      await expect(editContract(bm, { requestId: rid(), ...base(c.contractId), outsideRemovals: [sofa.id], reason: "تاني" })).rejects.toThrow(/اتلغى|مينفعش يتشال/);
      const other = await farContract({ days: 40, prefix: "OFX" });
      await expect(editContract(bm, { requestId: rid(), ...base(c.contractId), outsideRemovals: [other.items[0]!.id], reason: "غلط" })).rejects.toThrow(/مش في العقد/);
    }));

  it("once the line is ordered from the supplier the contract is locked, as for standard pieces", () =>
    live(async () => {
      const c = await farContract({ days: 40, prefix: "OFL" });
      await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: c.items[0]!.id, supplier: SUPPLIER });
      expect(await editableOutsideItems(c.contractId)).toHaveLength(0);
      await expect(editContract(bm, { requestId: rid(), ...base(c.contractId), outsideRemovals: [c.items[0]!.id], reason: "العميل لغى" })).rejects.toThrow(/دخل تصنيع/);
    }));

  it("changes the custom piece in one save (off + new), and adds one to a far contract; the factory hears of the new line", () =>
    live(async () => {
      const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
      const c = await farContract({ days: 40, prefix: "OFC", lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }], outside: [made(woodCategoryId, "سفرة لون جوز")] });
      const woodBefore = (await notes(wood.id, "contract.outside_made")).length;
      const res = await editContract(bm, {
        requestId: rid(), ...base(c.contractId), outsideRemovals: [c.items[0]!.id], outside: [made(woodCategoryId, "سفرة لون أبيض")], reason: "العميل غيّر اللون",
      });
      expect(res).toMatchObject({ outsideRemoved: 1, outsideAdded: 1 });
      const items = await prisma.contractOutsideItem.findMany({ where: { contractId: c.contractId }, orderBy: { createdAt: "asc" } });
      expect(items.map((i) => [i.note, i.status])).toEqual([["سفرة لون جوز", "CANCELLED"], ["سفرة لون أبيض", "OPEN"]]);
      expect((await notes(wood.id, "contract.outside_made")).length).toBe(woodBefore + 1);
      // The standard dining room is untouched and still nothing is held.
      expect((await reqStatus(c.contractId)).every((r) => r.qtyHeld === 0 && r.qtyReserved === 0)).toBe(true);

      // A displayed set added to a contract that waits is made again, never held in the showroom.
      const fsl = await loc("FSL");
      await editContract(bm, {
        requestId: rid(), ...base(c.contractId), reason: "العميل زوّد انتريه",
        outside: [{ kind: "DISPLAY", categoryId: uphCategoryId, isPiece: false, qty: 1, pieces: [], note: "انتريه كلاسيك", displayLocationId: fsl.id, remake: false }],
      });
      const added = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: c.contractId, categoryId: uphCategoryId } });
      expect(added).toMatchObject({ kind: "MADE", displayLocationId: null });
      expect(added.note).toMatch(/زي المعروض في/);
    }));

  it("the new «تصنيع» needs more days than the customer's date leaves: the edit says the earliest day", () =>
    live(async () =>
      withSetting("outsideMadeDays", 30, async () => {
        const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
        const c = await farContract({ days: 20, prefix: "OFT", outside: [], lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
        const res = await editContract(bm, { requestId: rid(), ...base(c.contractId), outside: [made(woodCategoryId, "سفرة لون خاص")], reason: "العميل زوّد سفرة خاصة" });
        expect(res.lateFor).toBe(inDays(30));
      }),
    ));

  it("a contract whose pieces are held takes no «تصنيع» (it would wait with them held)", () =>
    live(async () => {
      const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
      await addUnits(v.skus["ترابيزة سفرة"]!.id, "WH1", 1);
      const near = await createContractRequest(bm, {
        requestId: rid(), contractNumber: number("OFN"), customerName: "عميل المتابعة", customerPhone: phone, promisedDeliveryDate: inDays(5),
        lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
      });
      expect(near.held).toBe(1);
      await expect(editContract(bm, { requestId: rid(), ...base(near.contractId), outside: [made(woodCategoryId)], reason: "زوّد تصنيع" })).rejects.toThrow(/محجوزة وتسليمه قريب/);
      expect(await prisma.contractOutsideItem.count({ where: { contractId: near.contractId } })).toBe(0);

      // A displayed set taken as it is still fits a near contract; taking it off tells that showroom.
      const fsl = await loc("FSL");
      await editContract(bm, {
        requestId: rid(), ...base(near.contractId), reason: "العميل زوّد المعروض",
        outside: [{ kind: "DISPLAY", categoryId: uphCategoryId, isPiece: false, qty: 1, pieces: [], note: "انتريه معروض", displayLocationId: fsl.id, remake: false }],
      });
      const shown = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: near.contractId } });
      expect(shown).toMatchObject({ kind: "DISPLAY", status: "OPEN", displayLocationId: fsl.id });
      const before = (await notes(otherBm.id, "contract.outside_display")).length;
      await editContract(bm, { requestId: rid(), ...base(near.contractId), outsideRemovals: [shown.id], reason: "العميل رجع في المعروض" });
      const told = await notes(otherBm.id, "contract.outside_display");
      expect(told.length).toBe(before + 1);
      expect(told.at(-1)?.titleAr).toMatch(/فاضل معروض/);
    }));

  it("emptying is still refused, but a contract may be left with its outside lines only", () =>
    live(async () => {
      const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
      const c = await farContract({ days: 40, prefix: "OFO", lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
      const table = (await reqStatus(c.contractId))[0]!.requirementId;
      await expect(
        editContract(bm, { requestId: rid(), ...base(c.contractId), removals: [{ requirementId: table, qty: 1 }], outsideRemovals: [c.items[0]!.id], reason: "العميل لغى كل حاجة" }),
      ).rejects.toThrow(/العقد فاضي/);
      await editContract(bm, { requestId: rid(), ...base(c.contractId), removals: [{ requirementId: table, qty: 1 }], reason: "العميل لغى السفرة الاستاندر" });
      const s = await contractState(prisma, c.contractId);
      expect(s).toMatchObject({ owed: 0, outsideWaiting: 1, ready: false });
    }));
});
