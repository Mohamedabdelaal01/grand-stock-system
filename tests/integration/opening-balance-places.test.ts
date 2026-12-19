import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addOpeningBalance, openingPlaces } from "@/domain/stock/service";
import { loc, makeUser, makeVariant, rid } from "../helpers/fixtures";

/** Owner 2026-12-19: showrooms are all display, the warehouse has no display, and is the warehouse manager's only place. */
describe("opening balance by place", () => {
  it("a sound piece in a showroom is recorded on display, whoever enters it", async () => {
    const { skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const nsr = await loc("NSR");
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const admin = await makeUser("ADMIN");
    const a = await addOpeningBalance(bm, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1, status: "IN_STOCK" }] });
    const b = await addOpeningBalance(admin, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: skus["كومود"]!.id, qty: 2 }] });
    const units = await prisma.stockUnit.findMany({ where: { id: { in: [...a.unitIds, ...b.unitIds] } } });
    expect(units.map((u) => u.status)).toEqual(["ON_DISPLAY", "ON_DISPLAY", "ON_DISPLAY"]);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "units.opening", entityId: nsr.id, userId: admin.id }, orderBy: { createdAt: "desc" } });
    expect((log.after as { rows: { status: string }[] }).rows[0]!.status).toBe("ON_DISPLAY");
  });

  it("the warehouse takes sound or damaged pieces, never display", async () => {
    const { skus } = await makeVariant([["سرير", 1]]);
    const wh1 = await loc("WH1");
    const wm = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const r = await addOpeningBalance(wm, {
      requestId: rid(),
      locationId: wh1.id,
      rows: [
        { pieceSkuId: skus["سرير"]!.id, qty: 1, status: "IN_STOCK" },
        { pieceSkuId: skus["سرير"]!.id, qty: 1, status: "DAMAGED" },
      ],
    });
    const units = await prisma.stockUnit.findMany({ where: { id: { in: r.unitIds } }, orderBy: { serial: "asc" } });
    expect(units.map((u) => u.status)).toEqual(["IN_STOCK", "DAMAGED"]);
    await expect(
      addOpeningBalance(wm, { requestId: rid(), locationId: wh1.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1, status: "ON_DISPLAY" }] }),
    ).rejects.toThrow(/المخزن مفيهوش معروض/);
  });

  it("the warehouse manager records the warehouse only; the showroom is its branch manager's", async () => {
    const { skus } = await makeVariant([["سرير", 1]]);
    const alx = await loc("ALX");
    const wm = await makeUser("WAREHOUSE_MANAGER", "WH1");
    await expect(
      addOpeningBalance(wm, { requestId: rid(), locationId: alx.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1 }] }),
    ).rejects.toThrow(/رصيد المخزن بس/);
    expect(await prisma.stockUnit.count({ where: { pieceSkuId: skus["سرير"]!.id } })).toBe(0);

    const bm = await makeUser("BRANCH_MANAGER", "ALX");
    const admin = await makeUser("ADMIN");
    expect(openingPlaces(wm)).toEqual({ type: "WAREHOUSE" });
    expect(openingPlaces(bm)).toEqual({ type: "BRANCH", id: alx.id });
    expect(openingPlaces(admin)).toEqual({ type: { in: ["WAREHOUSE", "BRANCH"] } });
  });
});
