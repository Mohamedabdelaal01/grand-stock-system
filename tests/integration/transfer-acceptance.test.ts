import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { acceptTransfer, cancelTransfer, createTransfer, dispatchTransfer, editTransferItems, receiveTransferAll, rejectTransfer } from "@/domain/transfers/service";
import { lowStockSweep } from "@/domain/stock/low-stock";
import { addUnits, loc, makeUser, makeVariant, rid, unitStates, withSetting } from "../helpers/fixtures";

let alxBm: Actor, fslBm: Actor, wh: Actor, sales: Actor;

beforeAll(async () => {
  alxBm = await makeUser("BRANCH_MANAGER", "ALX");
  fslBm = await makeUser("BRANCH_MANAGER", "FSL");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  sales = await makeUser("SALES", "ALX");
});

const notes = (userId: string, type: string) => prisma.notification.findMany({ where: { userId, type }, orderBy: { createdAt: "asc" } });

describe("transfers between showrooms and the warehouse (owner 2026-12-15)", () => {
  it("a branch manager sends a full set from his showroom; the other showroom accepts, then receives all", async () => {
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const beds = await addUnits(v.skus["سرير"]!.id, "ALX", 2, "ON_DISPLAY");
    const nights = await addUnits(v.skus["كومود"]!.id, "ALX", 3, "ON_DISPLAY");
    const [alx, fsl] = [await loc("ALX"), await loc("FSL")];

    await expect(createTransfer(alxBm, { requestId: rid(), fromLocationId: fsl.id, toLocationId: alx.id, pieces: [{ pieceSkuId: v.skus["سرير"]!.id, qty: 1 }] })).rejects.toThrow(/بيبعته/);
    await expect(createTransfer(sales, { requestId: rid(), fromLocationId: alx.id, toLocationId: fsl.id, pieces: [{ pieceSkuId: v.skus["سرير"]!.id, qty: 1 }] })).rejects.toThrow();
    await expect(createTransfer(alxBm, { requestId: rid(), fromLocationId: alx.id, toLocationId: fsl.id, pieces: [{ pieceSkuId: v.skus["سرير"]!.id, qty: 3 }] })).rejects.toThrow(/فيه 2 بس/);
    await expect(createTransfer(alxBm, { requestId: rid(), fromLocationId: alx.id, toLocationId: fsl.id })).rejects.toThrow(/اختار القطع/);

    const t = await createTransfer(alxBm, {
      requestId: rid(),
      fromLocationId: alx.id,
      toLocationId: fsl.id,
      pieces: [{ pieceSkuId: v.skus["سرير"]!.id, qty: 1 }, { pieceSkuId: v.skus["كومود"]!.id, qty: 2 }],
    });
    expect(t.needsAcceptance).toBe(true);
    const items = await prisma.transferItem.findMany({ where: { transferId: t.id, removed: false } });
    expect(items).toHaveLength(3);
    const incoming = await notes(fslBm.id, "transfer.incoming");
    expect(incoming.at(-1)?.titleAr).toContain("3 قطعة");
    expect(incoming.at(-1)?.bodyAr).toContain("كومود");

    // Picked units can't be picked again by a second transfer; the sender can't edit it.
    await expect(createTransfer(alxBm, { requestId: rid(), fromLocationId: alx.id, toLocationId: fsl.id, pieces: [{ pieceSkuId: v.skus["سرير"]!.id, qty: 2 }] })).rejects.toThrow(/فيه 1 بس/);
    await expect(editTransferItems(alxBm, { requestId: rid(), transferId: t.id, removeUnitId: items[0]!.unitId })).rejects.toThrow(/الغي النقل/);

    await expect(dispatchTransfer(alxBm, { requestId: rid(), transferId: t.id })).rejects.toThrow(/يوافق/);
    await expect(acceptTransfer(alxBm, { requestId: rid(), transferId: t.id })).rejects.toThrow();
    await acceptTransfer(fslBm, { requestId: rid(), transferId: t.id });
    expect((await notes(alxBm.id, "transfer.accepted")).length).toBeGreaterThan(0);
    await expect(dispatchTransfer(fslBm, { requestId: rid(), transferId: t.id })).rejects.toThrow();
    await dispatchTransfer(alxBm, { requestId: rid(), transferId: t.id });
    await expect(receiveTransferAll(alxBm, { requestId: rid(), transferId: t.id })).rejects.toThrow();
    const r = await receiveTransferAll(fslBm, { requestId: rid(), transferId: t.id });
    expect(r.received).toBe(3);
    const moved = await unitStates(items.map((i) => i.unitId));
    expect(moved.every((u) => u.locationId === fsl.id && u.status === "ON_DISPLAY")).toBe(true);
    expect((await prisma.transfer.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("RECEIVED");
    const left = await unitStates([...beds, ...nights]);
    expect(left.filter((u) => u.locationId === alx.id)).toHaveLength(2);
  });

  it("the warehouse rejects with a reason: nothing moves and the sender is told", async () => {
    const v = await makeVariant([["نيش", 1]]);
    const ids = await addUnits(v.skus["نيش"]!.id, "ALX", 1, "ON_DISPLAY");
    const [alx, wh1] = [await loc("ALX"), await loc("WH1")];
    const t = await createTransfer(alxBm, { requestId: rid(), fromLocationId: alx.id, toLocationId: wh1.id, pieces: [{ pieceSkuId: v.skus["نيش"]!.id, qty: 1 }] });
    expect((await notes(wh.id, "transfer.incoming")).length).toBeGreaterThan(0);
    await expect(rejectTransfer(wh, { requestId: rid(), transferId: t.id, reason: "" })).rejects.toThrow();
    await expect(rejectTransfer(fslBm, { requestId: rid(), transferId: t.id, reason: "مش عايزينه" })).rejects.toThrow();
    await rejectTransfer(wh, { requestId: rid(), transferId: t.id, reason: "المخزن مليان" });
    const row = await prisma.transfer.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({ status: "CANCELLED", rejectReason: "المخزن مليان" });
    expect((await notes(alxBm.id, "transfer.rejected")).at(-1)?.bodyAr).toContain("المخزن مليان");
    expect((await unitStates(ids))[0]).toMatchObject({ locationId: alx.id, status: "ON_DISPLAY" });
    // The piece is free to be picked again.
    const t2 = await createTransfer(alxBm, { requestId: rid(), fromLocationId: alx.id, toLocationId: wh1.id, pieces: [{ pieceSkuId: v.skus["نيش"]!.id, qty: 1 }] });
    await cancelTransfer(alxBm, { requestId: rid(), transferId: t2.id });
    expect((await notes(wh.id, "transfer.cancelled")).length).toBeGreaterThan(0);
  });

  it("the warehouse manager bringing pieces into the warehouse needs nobody's acceptance; they land in stock", async () => {
    const v = await makeVariant([["ترابيزة سفرة", 1]], "غرف سفرة");
    await addUnits(v.skus["ترابيزة سفرة"]!.id, "ALX", 1, "ON_DISPLAY");
    const [alx, wh1] = [await loc("ALX"), await loc("WH1")];
    const t = await createTransfer(wh, { requestId: rid(), fromLocationId: alx.id, toLocationId: wh1.id, pieces: [{ pieceSkuId: v.skus["ترابيزة سفرة"]!.id, qty: 1 }] });
    expect(t.needsAcceptance).toBe(false);
    await dispatchTransfer(alxBm, { requestId: rid(), transferId: t.id });
    await receiveTransferAll(wh, { requestId: rid(), transferId: t.id });
    const [item] = await prisma.transferItem.findMany({ where: { transferId: t.id } });
    expect((await unitStates([item!.unitId]))[0]).toMatchObject({ locationId: wh1.id, status: "IN_STOCK" });
  });
});

describe("low stock in the main warehouse → the model's factory division (owner 2026-12-15)", () => {
  it("fires once when free full sets drop under the threshold, again only after recovering", async () => {
    const wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
    const uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const beds = await addUnits(v.skus["سرير"]!.id, "WH1", 3);
    await addUnits(v.skus["كومود"]!.id, "WH1", 6);
    const already = await makeVariant([["سرير", 1]]);
    await addUnits(already.skus["سرير"]!.id, "WH1", 1);
    const mine = async () => (await notes(wood.id, "stock.low")).filter((n) => n.titleAr.includes(v.model.nameAr));

    await withSetting("lowStockSets", 2, async () => {
      await lowStockSweep(); // first look: recorded only
      expect(await mine()).toHaveLength(0);
      expect((await notes(wood.id, "stock.low")).some((n) => n.titleAr.includes(already.model.nameAr))).toBe(false);

      await prisma.stockUnit.update({ where: { id: beds[0]! }, data: { status: "DAMAGED" } });
      await lowStockSweep(); // 2 sets: not under 2
      expect(await mine()).toHaveLength(0);

      await prisma.stockUnit.update({ where: { id: beds[1]! }, data: { status: "DAMAGED" } });
      await lowStockSweep(); // 1 set
      await lowStockSweep(); // still 1: no repeat
      const n = await mine();
      expect(n).toHaveLength(1);
      expect(n[0]!.titleAr).toContain("فاضل 1 طقم");
      expect((await notes(uph.id, "stock.low")).filter((x) => x.titleAr.includes(v.model.nameAr))).toHaveLength(0);

      await prisma.stockUnit.update({ where: { id: beds[1]! }, data: { status: "IN_STOCK" } });
      await lowStockSweep(); // back to 2: cleared
      await prisma.stockUnit.update({ where: { id: beds[1]! }, data: { status: "DAMAGED" } });
      await lowStockSweep();
      expect(await mine()).toHaveLength(2);
    });
  });
});
