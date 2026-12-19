import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, decideReservation } from "@/domain/contracts/service";
import { deliverContract, deliveryPlan } from "@/domain/contracts/delivery";
import { advanceProduction, receiveProduction } from "@/domain/production/service";
import { addOpeningBalance, voidUnit } from "@/domain/stock/service";
import { addMissingPart, resolveMissingPart, setUnitsBin } from "@/domain/stock/places";
import { binsOverview, binUnits, contractDeliveries, openMissingParts, openMissingPartsCount, unitParts, unitPlaces } from "@/domain/queries/places";
import { saveSettings as updateSettings } from "@/domain/admin/service";
import { getSettings } from "@/domain/core/settings";
import { addUnits, inDays, loc, makeUser, makeVariant, rid, unitStates, withSetting } from "../helpers/fixtures";

/** Owner 2026-12-19 (DECISIONS 106): bays, missing parts and who handed over / carried a delivery. */
let wh: Actor, sales: Actor, manager: Actor, otherManager: Actor, wood: Actor, admin: Actor;

beforeAll(async () => {
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  sales = await makeUser("SALES", "NSR");
  manager = await makeUser("BRANCH_MANAGER", "NSR");
  otherManager = await makeUser("BRANCH_MANAGER", "ALX");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  admin = await makeUser("ADMIN");
});

async function base() {
  const s = await getSettings(prisma);
  return { ...s, contractNumberScope: s.contractNumberScope as "branch" | "company", digits: s.digits as "latin" | "arabic-indic" };
}

async function binOf(id: string) {
  return (await prisma.stockUnit.findUniqueOrThrow({ where: { id }, select: { bin: true } })).bin;
}

describe("warehouse bays", () => {
  it("only bays from the admin list, only pieces in the warehouse, one BIN_CHANGE movement each", async () => {
    const v = await makeVariant([["دولاب", 1]]);
    const ids = await addUnits(v.skus["دولاب"]!.id, "WH1", 2);
    const [shown] = await addUnits(v.skus["دولاب"]!.id, "NSR", 1);

    await expect(setUnitsBin(wh, { requestId: rid(), unitIds: ids, bin: "ب99" })).rejects.toThrow(/قايمة أماكن التسكين/);
    await expect(setUnitsBin(wh, { requestId: rid(), unitIds: [shown!], bin: "ب1" })).rejects.toThrow(/المخزن/);
    await expect(setUnitsBin(sales, { requestId: rid(), unitIds: ids, bin: "ب1" })).rejects.toThrow();
    await expect(setUnitsBin(manager, { requestId: rid(), unitIds: ids, bin: "ب1" })).rejects.toThrow();

    const before = (await binsOverview()).bins.find((b) => b.name === "ح2")!.count;
    const r = await setUnitsBin(wh, { requestId: rid(), unitIds: ids, bin: "ح2" });
    expect(r).toMatchObject({ changed: 2 });
    expect(await binOf(ids[0]!)).toBe("ح2");
    const moves = await prisma.stockMovement.findMany({ where: { unitId: { in: ids }, type: "BIN_CHANGE" } });
    expect(moves).toHaveLength(2);
    expect(moves[0]!.note).toBe("من غير مكان ← ح2");
    expect((await binsOverview()).bins.find((b) => b.name === "ح2")!.count).toBe(before + 2);
    expect((await binUnits("ح2")).map((u) => u.id)).toEqual(expect.arrayContaining(ids));

    // Same bay again changes nothing; back to "no bay" is allowed.
    expect(await setUnitsBin(wh, { requestId: rid(), unitIds: ids, bin: "ح2" })).toMatchObject({ changed: 0 });
    await setUnitsBin(wh, { requestId: rid(), unitIds: [ids[1]!], bin: null });
    expect(await binOf(ids[1]!)).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "units.bin", entityId: { in: ids } } })).toBeGreaterThan(0);
  });

  it("a removed bay stays on its pieces, but new pieces can't be put there", async () => {
    const v = await makeVariant([["كومود", 1]]);
    const [id] = await addUnits(v.skus["كومود"]!.id, "WH1", 1);
    await setUnitsBin(wh, { requestId: rid(), unitIds: [id!], bin: "مكتب" });
    const s = await base();
    await withSetting("warehouseBins", s.warehouseBins, async () => {
      await updateSettings(admin, { ...s, warehouseBins: s.warehouseBins.filter((b) => b !== "مكتب") });
      expect(await binOf(id!)).toBe("مكتب");
      const o = await binsOverview();
      expect(o.bins.find((b) => b.name === "مكتب")).toMatchObject({ listed: false });
      const [other] = await addUnits(v.skus["كومود"]!.id, "WH1", 1);
      await expect(setUnitsBin(wh, { requestId: rid(), unitIds: [other!], bin: "مكتب" })).rejects.toThrow(/قايمة/);
    });
  });

  it("opening balance and factory receipt put pieces in a bay; delivery clears it and records who handed over", async () => {
    const wh1 = await loc("WH1");
    const nsr = await loc("NSR");
    const v = await makeVariant([["سرير", 1], ["تسريحة", 1]]);
    const bed = v.skus["سرير"]!.id;
    const dresser = v.skus["تسريحة"]!.id;

    // A bay only fits a warehouse.
    await expect(addOpeningBalance(manager, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: bed, qty: 1, status: "ON_DISPLAY", bin: "ب1" }] })).rejects.toThrow(/المخزن/);
    await expect(addOpeningBalance(wh, { requestId: rid(), locationId: wh1.id, rows: [{ pieceSkuId: bed, qty: 1, bin: "ب77" }] })).rejects.toThrow(/قايمة/);

    const ob = await addOpeningBalance(wh, {
      requestId: rid(),
      locationId: wh1.id,
      rows: [{ pieceSkuId: bed, qty: 1, bin: "ب3", missingPart: "برواز" }],
    });
    const [bedId] = ob.unitIds;
    expect(await binOf(bedId!)).toBe("ب3");
    expect((await unitParts(bedId!)).map((p) => p.note)).toEqual(["برواز"]);

    // The dresser is short → BM approval sends a CONTRACT request to the factory.
    const number = `WP-${Date.now()}`;
    const c = await createContractRequest(sales, {
      requestId: rid(), contractNumber: number, customerName: "عميل الباكيات", customerPhone: "01012345678", promisedDeliveryDate: inDays(25),
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    await decideReservation(manager, { requestId: rid(), reservationId: c.reservationId!, approve: true });
    const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: c.contractId } });
    await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(5) });
    await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: pr.id, pieceSkuId: dresser } });
    await expect(receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, bin: "ب77", lines: [{ lineId: line.id, qty: 1 }] })).rejects.toThrow(/قايمة/);
    await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, bin: "ح4", lines: [{ lineId: line.id, qty: 1 }] });
    const dresserUnit = await prisma.stockUnit.findFirstOrThrow({ where: { pieceSkuId: dresser, productionRequestId: pr.id } });
    expect(dresserUnit.bin).toBe("ح4");

    // The delivery list shows each piece's bay and its missing part (a warning, not a block).
    const plan = await deliveryPlan(prisma, wh, c.contractId);
    const places = await unitPlaces(plan.units.map((u) => u.unitId));
    expect(places.get(bedId!)).toMatchObject({ bin: "ب3", parts: [expect.objectContaining({ note: "برواز" })] });
    expect(places.get(dresserUnit.id)?.bin).toBe("ح4");

    await expect(
      deliverContract(wh, { requestId: rid(), contractId: c.contractId, unitIds: plan.units.map((u) => u.unitId), handedBy: "x".repeat(40) }),
    ).rejects.toThrow();
    await deliverContract(wh, { requestId: rid(), contractId: c.contractId, unitIds: plan.units.map((u) => u.unitId), handedBy: "يوسف", shippedBy: "عربيه غريبه" });
    const after = await unitStates([bedId!, dresserUnit.id]);
    expect(after.every((u) => u.status === "DELIVERED")).toBe(true);
    expect(await binOf(bedId!)).toBeNull();
    expect(await binOf(dresserUnit.id)).toBeNull();

    const hand = await contractDeliveries(c.contractId);
    expect(hand).toHaveLength(1);
    expect(hand[0]).toMatchObject({ units: 2, place: wh1.nameAr, handedBy: "يوسف", shippedBy: "عربيه غريبه" });
    // Handed-over rows are a ledger: no edits, no deletes.
    await expect(prisma.contractDelivery.update({ where: { id: hand[0]!.id }, data: { handedBy: "حسام" } })).rejects.toThrow();
    await expect(prisma.contractDelivery.delete({ where: { id: hand[0]!.id } })).rejects.toThrow();
    // A delivered piece's missing part no longer shows on the warehouse list.
    expect((await openMissingParts(wh)).some((p) => p.unitId === bedId)).toBe(false);
  });

  it("voiding a piece clears its bay", async () => {
    const v = await makeVariant([["نيش", 1]]);
    const [id] = await addUnits(v.skus["نيش"]!.id, "WH1", 1);
    await setUnitsBin(wh, { requestId: rid(), unitIds: [id!], bin: "ب5" });
    await voidUnit(wh, { requestId: rid(), unitId: id!, reason: "اتسجلت غلط" });
    expect(await binOf(id!)).toBeNull();
  });
});

describe("missing parts", () => {
  it("the warehouse notes and completes them; a branch manager only on his showroom's pieces", async () => {
    const v = await makeVariant([["بوفيه", 1]]);
    const [whId] = await addUnits(v.skus["بوفيه"]!.id, "WH1", 1);
    const [nsrId] = await addUnits(v.skus["بوفيه"]!.id, "NSR", 1, "ON_DISPLAY");

    await expect(addMissingPart(wh, { requestId: rid(), unitId: whId!, note: "ق" })).rejects.toThrow();
    await expect(addMissingPart(sales, { requestId: rid(), unitId: whId!, note: "قرصة" })).rejects.toThrow();
    await expect(addMissingPart(manager, { requestId: rid(), unitId: whId!, note: "قرصة" })).rejects.toThrow(/فرعك/);
    await expect(addMissingPart(otherManager, { requestId: rid(), unitId: nsrId!, note: "قرصة" })).rejects.toThrow();

    const before = await openMissingPartsCount(wh);
    const a = await addMissingPart(wh, { requestId: rid(), unitId: whId!, note: "قرصة بوفيه" });
    const b = await addMissingPart(manager, { requestId: rid(), unitId: nsrId!, note: "رف" });
    expect(await openMissingPartsCount(wh)).toBe(before + 2);
    // The branch manager sees his showroom's parts only.
    const mine = await openMissingParts(manager);
    expect(mine.map((p) => p.id)).toContain(b.id);
    expect(mine.map((p) => p.id)).not.toContain(a.id);
    expect(new Set(mine.map((p) => p.location)).size).toBe(1);
    expect((await openMissingParts(otherManager)).map((p) => p.id)).not.toContain(b.id);

    await expect(resolveMissingPart(manager, { requestId: rid(), partId: a.id })).rejects.toThrow();
    await resolveMissingPart(wh, { requestId: rid(), partId: a.id, note: "وصلت من المصنع" });
    await expect(resolveMissingPart(wh, { requestId: rid(), partId: a.id })).rejects.toThrow(/قبل كده/);
    const parts = await unitParts(whId!);
    expect(parts[0]).toMatchObject({ note: "قرصة بوفيه", resolveNote: "وصلت من المصنع", resolvedBy: wh.nameAr });
    expect(await openMissingPartsCount(wh)).toBe(before + 1);
    expect(await prisma.auditLog.count({ where: { action: { in: ["unit.part_missing", "unit.part_completed"] }, entityId: { in: [whId!, nsrId!] } } })).toBe(3);
    await expect(prisma.unitMissingPart.delete({ where: { id: a.id } })).rejects.toThrow();
  });
});

describe("settings lists", () => {
  it("trims, drops blanks and duplicates, and refuses very long names", async () => {
    const s = await base();
    await withSetting("deliveryStaff", s.deliveryStaff, () =>
      withSetting("shippers", s.shippers, async () => {
        await updateSettings(admin, { ...s, deliveryStaff: [" يوسف ", "", "يوسف", "حسام"], shippers: ["شريف"] });
        const n = await getSettings(prisma);
        expect(n.deliveryStaff).toEqual(["يوسف", "حسام"]);
        expect(n.shippers).toEqual(["شريف"]);
        await expect(updateSettings(admin, { ...(await base()), warehouseBins: ["x".repeat(31)] })).rejects.toThrow();
      }),
    );
  });
});
