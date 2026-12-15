import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { applyStockLoad } from "@/domain/stock/load";
import { createContractRequest } from "@/domain/contracts/service";
import { addUnits, inDays, makeUser, makeVariant, rid, unitStates } from "../helpers/fixtures";

describe("one-time stock load (owner's real opening stock)", () => {
  it("cancels every other live unit (releasing holds), registers full sets once, and never runs twice", async () => {
    const sales = await makeUser("SALES", "ALX");
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const model = await prisma.productModel.findUniqueOrThrow({ where: { id: v.model.id } });
    const old = await addUnits(v.skus["سرير"]!.id, "WH1", 2);
    const showroom = await addUnits(v.skus["كومود"]!.id, "NSR", 1, "ON_DISPLAY");
    await createContractRequest(sales, {
      promisedDeliveryDate: inDays(30),
      requestId: rid(),
      contractNumber: `SL-${Date.now()}`,
      customerName: "عميل",
      customerPhone: "01212345678",
      lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["سرير"]!.id, qty: 1 }],
    });
    expect((await unitStates(old)).some((u) => u.commitment === "HELD")).toBe(true);

    const load = { marker: rid(), locationCode: "WH1", reason: "تصفير المخزون", voidOthers: true, sets: [{ model: model.code, sets: 3 }] };
    const r = await applyStockLoad(load);
    expect(r).toMatchObject({ skipped: false, created: 9 });
    expect(r.released).toBeGreaterThanOrEqual(1);
    expect(r.voided).toBeGreaterThanOrEqual(3);
    expect((await unitStates([...old, ...showroom])).every((u) => u.status === "VOID")).toBe(true);
    const fresh = await prisma.stockUnit.findMany({ where: { status: "IN_STOCK", pieceSku: { variantId: v.variant.id } } });
    expect(fresh).toHaveLength(9);

    expect(await applyStockLoad(load)).toMatchObject({ skipped: true, created: 0 });
    await expect(applyStockLoad({ ...load, marker: rid(), sets: [{ model: "NO-SUCH", sets: 1 }] })).rejects.toThrow(/مش في الكتالوج/);
  });
});
