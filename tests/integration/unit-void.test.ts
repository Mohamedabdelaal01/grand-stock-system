import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addOpeningBalance, voidUnit } from "@/domain/stock/service";
import { createContractRequest } from "@/domain/contracts/service";
import { stockCards } from "@/domain/queries/stock";
import { addUnits, inDays, loc, makeUser, makeVariant, rid, unitStates } from "../helpers/fixtures";

describe("cancel a unit registered by mistake (ENTRY_VOID)", () => {
  it("warehouse cancels a free unit: status VOID, history kept, out of stock, label leaves the queue, CEO told", async () => {
    const wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const ceo = await makeUser("CEO");
    const { variant, skus } = await makeVariant([["سرير", 1]], "غرف نوم");
    const wh1 = await loc("WH1");
    const { unitIds } = await addOpeningBalance(wh, { requestId: rid(), locationId: wh1.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 2 }] });
    const [a, b] = unitIds as [string, string];

    await expect(voidUnit(wh, { requestId: rid(), unitId: a, reason: "" })).rejects.toThrow(/سبب/);
    const requestId = rid();
    await voidUnit(wh, { requestId, unitId: a, reason: "اتسجلت مرتين" });
    await voidUnit(wh, { requestId, unitId: a, reason: "اتسجلت مرتين" }); // idempotent

    const [ua, ub] = await unitStates([a, b]);
    expect(ua!.status).toBe("VOID");
    expect(ub!.status).toBe("IN_STOCK");
    const moves = await prisma.stockMovement.findMany({ where: { unitId: a }, orderBy: { id: "asc" } });
    expect(moves.map((m) => m.type)).toEqual(["OPENING_BALANCE", "ENTRY_VOID"]);
    expect(moves[1]).toMatchObject({ fromStatus: "IN_STOCK", toStatus: "VOID", note: "اتسجلت مرتين" });
    expect(await prisma.auditLog.count({ where: { action: "unit.void", entityId: a } })).toBe(1);
    expect(await prisma.labelQueue.count({ where: { unitId: a, printedAt: null } })).toBe(0);
    expect(await prisma.labelQueue.count({ where: { unitId: b, printedAt: null } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: ceo.id, type: "unit.void" } })).toBeGreaterThan(0);

    const { cards } = await stockCards({ q: variant.sku });
    const piece = cards.find((c) => c.variantId === variant.id)!.pieces[0]!;
    expect(piece.byLocation[wh1.id]).toMatchObject({ free: 1 });

    // One way: a cancelled unit can't be cancelled again or moved.
    await expect(voidUnit(wh, { requestId: rid(), unitId: a, reason: "تاني" })).rejects.toThrow(/مش ينفع تتلغي/);
  });

  it("refuses a unit held for a contract until it is released", async () => {
    const wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const sales = await makeUser("SALES", "ALX");
    const v = await makeVariant([["كرسي", 1]]);
    const [id] = await addUnits(v.skus["كرسي"]!.id, "WH1", 1);
    await createContractRequest(sales, {
      promisedDeliveryDate: inDays(30),
      requestId: rid(),
      contractNumber: `VD-${Date.now()}`,
      customerName: "عميل",
      customerPhone: "01212345678",
      lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["كرسي"]!.id, qty: 1 }],
    });
    expect((await unitStates([id!]))[0]!.commitment).toBe("HELD");
    await expect(voidUnit(wh, { requestId: rid(), unitId: id!, reason: "غلط" })).rejects.toThrow(/فكّها من العقد/);
  });

  it("branch manager: only his own showroom's opening balance; sales never", async () => {
    const { skus } = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const nsr = await loc("NSR");
    const mine = await addOpeningBalance(bm, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: skus["ترابيزة سفرة"]!.id, qty: 1, status: "ON_DISPLAY" }] });
    const [other] = await addUnits(skus["ترابيزة سفرة"]!.id, "ALX", 1, "ON_DISPLAY");
    const [fromWarehouse] = await addUnits(skus["ترابيزة سفرة"]!.id, "WH1", 1);

    const sales = await makeUser("SALES", "NSR");
    await expect(voidUnit(sales, { requestId: rid(), unitId: mine.unitIds[0]!, reason: "غلط" })).rejects.toThrow();
    await expect(voidUnit(bm, { requestId: rid(), unitId: other!, reason: "غلط" })).rejects.toThrow(/فرعك/);
    await expect(voidUnit(bm, { requestId: rid(), unitId: fromWarehouse!, reason: "غلط" })).rejects.toThrow(/فرعك/);

    // A unit that reached his branch by transfer (first entry elsewhere) is the warehouse's call.
    const moved = await prisma.stockUnit.update({ where: { id: fromWarehouse! }, data: { locationId: nsr.id } });
    await expect(voidUnit(bm, { requestId: rid(), unitId: moved.id, reason: "غلط" })).rejects.toThrow(/رصيد معرض/);

    await voidUnit(bm, { requestId: rid(), unitId: mine.unitIds[0]!, reason: "اتسجلت لون غلط" });
    expect((await unitStates([mine.unitIds[0]!]))[0]!.status).toBe("VOID");
  });
});
