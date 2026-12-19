import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { getSettings, labelsEnabled } from "@/domain/core/settings";
import { approveCount, createCountSession, scanCount, setCountQuantity, submitCount } from "@/domain/counts/service";
import { createContractRequest, decideReservation } from "@/domain/contracts/service";
import { returnableUnits } from "@/domain/queries/returns";
import { reportDoc } from "@/domain/reports";
import { addUnits, deliverAll, inDays, loc, makeUser, makeVariant, rid, unitStates, withSetting } from "../helpers/fixtures";

/** Owner 2026-12-19 (DECISIONS 105): no QR labels or serials for now. */
let wh: Actor, counter: Actor, sales: Actor, manager: Actor, ceo: Actor;

beforeAll(async () => {
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  counter = await makeUser("COUNTER", "WH1");
  sales = await makeUser("SALES", "ALX");
  manager = await makeUser("BRANCH_MANAGER", "ALX");
  ceo = await makeUser("CEO");
});

async function freshModel(pieces: [string, number][]) {
  const v = await makeVariant(pieces);
  const cat = await prisma.category.create({ data: { nameAr: `فئة بالعدد ${Date.now()}-${Math.random()}` } });
  await prisma.productModel.update({ where: { id: v.model.id }, data: { categoryId: cat.id } });
  return { ...v, categoryId: cat.id };
}

describe("labels switch", () => {
  it("is off by default and can be turned on", async () => {
    expect((await getSettings(prisma)).labelsEnabled).toBe(false);
    expect(await labelsEnabled(prisma)).toBe(false);
    expect(await withSetting("labelsEnabled", true, () => labelsEnabled(prisma))).toBe(true);
  });
});

describe("count by quantity", () => {
  it("missing pieces become lost, counted-back ones return, extra ones become new units", async () => {
    const v = await freshModel([["تسريحة", 1], ["شوفونيرة", 1]]);
    const t = v.skus["تسريحة"]!.id;
    const m = v.skus["شوفونيرة"]!.id;
    const ids = await addUnits(t, "WH1", 3);
    const wh1 = await loc("WH1");

    const s1 = await createCountSession(wh, { requestId: rid(), locationId: wh1.id, categoryId: v.categoryId, assignedTo: counter.id });
    expect((await prisma.countSession.findUniqueOrThrow({ where: { id: s1.id } })).mode).toBe("QUANTITY");
    await expect(scanCount(counter, { requestId: rid(), sessionId: s1.id, scan: "U-000001" })).rejects.toThrow(/بالعدد/);
    const other = await makeUser("COUNTER", "WH1");
    await expect(setCountQuantity(other, { requestId: rid(), sessionId: s1.id, pieceSkuId: t, quantity: 1 })).rejects.toThrow(/متعيّنة/);
    const outside = await makeVariant([["فوتيه", 1]]);
    await expect(setCountQuantity(counter, { requestId: rid(), sessionId: s1.id, pieceSkuId: outside.skus["فوتيه"]!.id, quantity: 1 })).rejects.toThrow(/القسم/);
    await expect(setCountQuantity(counter, { requestId: rid(), sessionId: s1.id, pieceSkuId: t, quantity: -1 })).rejects.toThrow();

    // The counter types 5, corrects it to 2: the last number counts.
    await setCountQuantity(counter, { requestId: rid(), sessionId: s1.id, pieceSkuId: t, quantity: 5 });
    const r = await setCountQuantity(counter, { requestId: rid(), sessionId: s1.id, pieceSkuId: t, quantity: 2 });
    expect(r).toMatchObject({ quantity: 2, total: 2 });
    const sub1 = await submitCount(counter, { requestId: rid(), sessionId: s1.id });
    expect(sub1).toMatchObject({ variances: 1, expected: 3, scanned: 2 });
    const q1 = await prisma.countQuantity.findFirstOrThrow({ where: { sessionId: s1.id, pieceSkuId: t } });
    expect(q1).toMatchObject({ quantity: 2, expected: 3 });
    await approveCount(wh, { requestId: rid(), sessionId: s1.id });
    const lost = (await unitStates(ids)).filter((u) => u.status === "LOST");
    expect(lost).toHaveLength(1);

    // Second count: 4 تسريحة (1 lost comes back + 1 new) and 1 شوفونيرة nobody had recorded.
    const s2 = await createCountSession(wh, { requestId: rid(), locationId: wh1.id, categoryId: v.categoryId });
    await setCountQuantity(wh, { requestId: rid(), sessionId: s2.id, pieceSkuId: t, quantity: 4 });
    await setCountQuantity(wh, { requestId: rid(), sessionId: s2.id, pieceSkuId: m, quantity: 1 });
    const sub2 = await submitCount(wh, { requestId: rid(), sessionId: s2.id });
    expect(sub2.variances).toBe(3);
    const kinds = (await prisma.countVariance.findMany({ where: { sessionId: s2.id, resolution: null } })).map((x) => x.kind).sort();
    expect(kinds).toEqual(["EXTRA", "EXTRA", "UNEXPECTED"]);
    const ap = await approveCount(wh, { requestId: rid(), sessionId: s2.id });
    expect(ap.adjusted).toBe(3);
    expect((await unitStates([lost[0]!.id]))[0]).toMatchObject({ status: "IN_STOCK", locationId: wh1.id });
    expect(await prisma.stockUnit.count({ where: { pieceSkuId: t, locationId: wh1.id, status: "IN_STOCK" } })).toBe(4);
    expect(await prisma.stockUnit.count({ where: { pieceSkuId: m, locationId: wh1.id, status: "IN_STOCK" } })).toBe(1);
    const found = await prisma.stockMovement.count({ where: { refType: "count_session", refId: s2.id, type: "COUNT_ADJUST_FOUND" } });
    expect(found).toBe(3);
  });

  it("a piece in the list nobody typed counts as zero, over the threshold the CEO approves", async () => {
    const v = await freshModel([["نيش", 1]]);
    const sku = v.skus["نيش"]!.id;
    await addUnits(sku, "WH1", 5);
    const wh1 = await loc("WH1");
    const s = await createCountSession(wh, { requestId: rid(), locationId: wh1.id, categoryId: v.categoryId });
    const sub = await submitCount(wh, { requestId: rid(), sessionId: s.id });
    expect(sub.variances).toBe(5);
    expect(await prisma.countQuantity.findFirstOrThrow({ where: { sessionId: s.id, pieceSkuId: sku } })).toMatchObject({ quantity: 0, expected: 5 });
    await expect(approveCount(wh, { requestId: rid(), sessionId: s.id })).rejects.toThrow(/مدير الشركة/);
    await approveCount(ceo, { requestId: rid(), sessionId: s.id });
    expect(await prisma.stockUnit.count({ where: { pieceSkuId: sku, status: "LOST" } })).toBe(5);
  });

  it("scanned counts still work when the switch is on", async () => {
    const v = await freshModel([["مكتب", 1]]);
    const [id] = await addUnits(v.skus["مكتب"]!.id, "WH1", 1);
    const wh1 = await loc("WH1");
    const s = await withSetting("labelsEnabled", true, () => createCountSession(wh, { requestId: rid(), locationId: wh1.id, categoryId: v.categoryId }));
    expect((await prisma.countSession.findUniqueOrThrow({ where: { id: s.id } })).mode).toBe("SCAN");
    await expect(setCountQuantity(wh, { requestId: rid(), sessionId: s.id, pieceSkuId: v.skus["مكتب"]!.id, quantity: 1 })).rejects.toThrow(/بالمسح/);
    const [u] = await unitStates([id!]);
    await scanCount(wh, { requestId: rid(), sessionId: s.id, scan: u!.serial });
    expect((await submitCount(wh, { requestId: rid(), sessionId: s.id })).variances).toBe(0);
  });
});

describe("returns without scanning", () => {
  it("lists the pieces the customer has on the contract", async () => {
    const v = await makeVariant([["ترابيزة سفرة", 1], ["كرسي", 2]]);
    await addUnits(v.skus["ترابيزة سفرة"]!.id, "WH1", 1);
    await addUnits(v.skus["كرسي"]!.id, "WH1", 2);
    const res = await createContractRequest(sales, {
      promisedDeliveryDate: inDays(30),
      requestId: rid(),
      contractNumber: `NL-${Date.now()}`,
      customerName: "عميل",
      customerPhone: "01212345678",
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    expect(await returnableUnits(res.contractId)).toEqual([]);
    await decideReservation(manager, { requestId: rid(), reservationId: res.reservationId!, approve: true });
    await deliverAll(wh, res.contractId);
    const list = await returnableUnits(res.contractId);
    expect(list).toHaveLength(3);
    expect(list.filter((x) => x.piece.startsWith("كرسي"))).toHaveLength(2);
  });
});

describe("reports without serials", () => {
  it("drops the serial chips and the serial column, keeps the numbers", async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const a: Actor = { id: admin.id, role: "ADMIN", locationId: null, nameAr: "admin" };
    const v = await makeVariant([["بوفيه", 1]]);
    await addUnits(v.skus["بوفيه"]!.id, "WH1", 2);
    const off = await reportDoc(a, "stock", {});
    const on = await withSetting("labelsEnabled", true, () => reportDoc(a, "stock", {}));
    const chips = (d: typeof off) =>
      d.sections.flatMap((s) => s.items).flatMap((it) => (it.type === "card" ? it.lines.flatMap((l) => [...l.headlineSerials, ...l.groups.flatMap((g) => g.serials)]) : it.rows.flatMap((r) => r.details?.flatMap((x) => x.serials) ?? [])));
    expect(chips(on).length).toBeGreaterThan(0);
    expect(chips(off)).toHaveLength(0);
    expect(off.extraSheets.some((s) => s.columns.some((c) => c.key === "serial"))).toBe(false);
    expect(on.extraSheets.some((s) => s.columns.some((c) => c.key === "serial"))).toBe(true);
    expect(off.tiles.map((t) => t.value)).toEqual(on.tiles.map((t) => t.value));
  });
});
