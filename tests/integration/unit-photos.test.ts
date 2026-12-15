import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addOpeningBalance, addUnitPhotos } from "@/domain/stock/service";
import { authorizeAttachment, photosOf, uploadPhoto } from "@/domain/production/attachments";
import { stockCards } from "@/domain/queries/stock";
import { loc, makeUser, makeVariant, rid } from "../helpers/fixtures";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

describe("photos of display pieces (another colour)", () => {
  it("links opening-balance photos to every unit of the line, and every branch can see them on the stock card", async () => {
    const wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const { variant, skus } = await makeVariant([["كنبة 3", 1], ["فوتيه", 2]], "انتريهات");
    const nsr = await loc("NSR");
    const p1 = await uploadPhoto(wh, "UNIT_PHOTO", { name: "a.jpg", bytes: JPEG });
    const p2 = await uploadPhoto(wh, "UNIT_PHOTO", { name: "b.jpg", bytes: JPEG });
    const res = await addOpeningBalance(wh, {
      requestId: rid(),
      locationId: nsr.id,
      rows: [
        { pieceSkuId: skus["فوتيه"]!.id, qty: 2, status: "ON_DISPLAY", photoIds: [p1.id, p2.id] },
        { pieceSkuId: skus["كنبة 3"]!.id, qty: 1, status: "ON_DISPLAY" },
      ],
    });
    expect(res.count).toBe(3);
    const photos = await photosOf(prisma, "stock_unit", res.unitIds);
    expect(res.unitIds.map((id) => photos.get(id)?.length ?? 0)).toEqual([2, 2, 0]);

    // A salesperson of another branch opens the photo (no customer data on a unit).
    const sales = await makeUser("SALES", "ALX");
    await expect(authorizeAttachment(sales, p1.id)).resolves.toMatchObject({ id: p1.id });

    const { cards } = await stockCards({ q: variant.sku });
    const card = cards.find((c) => c.variantId === variant.id)!;
    expect(card.photosByLocation[nsr.id]).toHaveLength(2);
    expect(card.photosByLocation[nsr.id]![0]).toMatchObject({ pieceName: "فوتيه", onDisplay: true, photoIds: [p1.id, p2.id] });
  });

  it("adds photos to one unit: warehouse anywhere, branch manager only in his branch, at most 3, sales never", async () => {
    const wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const { skus } = await makeVariant([["سرير", 1]], "غرف نوم");
    const nsr = await loc("NSR");
    const { unitIds: [unitId] } = await addOpeningBalance(wh, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1, status: "ON_DISPLAY" }] });

    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const a = await uploadPhoto(bm, "UNIT_PHOTO", { name: "a.jpg", bytes: JPEG });
    await addUnitPhotos(bm, { requestId: rid(), unitId: unitId!, photoIds: [a.id] });
    expect((await photosOf(prisma, "stock_unit", [unitId!])).get(unitId!)).toEqual([a.id]);
    expect(await prisma.auditLog.count({ where: { action: "unit.photos", entityId: unitId! } })).toBe(1);

    const other = await makeUser("BRANCH_MANAGER", "ALX");
    const b = await uploadPhoto(other, "UNIT_PHOTO", { name: "b.jpg", bytes: JPEG });
    await expect(addUnitPhotos(other, { requestId: rid(), unitId: unitId!, photoIds: [b.id] })).rejects.toThrow(/فرعك/);

    const sales = await makeUser("SALES", "NSR");
    await expect(uploadPhoto(sales, "UNIT_PHOTO", { name: "c.jpg", bytes: JPEG })).rejects.toThrow();

    const more = await Promise.all([1, 2, 3].map((i) => uploadPhoto(wh, "UNIT_PHOTO", { name: `${i}.jpg`, bytes: JPEG })));
    await expect(addUnitPhotos(wh, { requestId: rid(), unitId: unitId!, photoIds: more.map((m) => m.id) })).rejects.toThrow(/3/);
    await addUnitPhotos(wh, { requestId: rid(), unitId: unitId!, photoIds: more.slice(0, 2).map((m) => m.id) });
    expect((await photosOf(prisma, "stock_unit", [unitId!])).get(unitId!)).toHaveLength(3);
  });
});

describe("showroom opening balance by the branch manager", () => {
  it("records pieces in his own branch only; sales can't", async () => {
    const { skus } = await makeVariant([["سرير", 1]], "غرف نوم");
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const nsr = await loc("NSR");
    const alx = await loc("ALX");
    const photo = await uploadPhoto(bm, "UNIT_PHOTO", { name: "a.jpg", bytes: JPEG });
    const res = await addOpeningBalance(bm, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1, status: "ON_DISPLAY", photoIds: [photo.id] }] });
    const unit = await prisma.stockUnit.findUniqueOrThrow({ where: { id: res.unitIds[0]! } });
    expect(unit).toMatchObject({ locationId: nsr.id, status: "ON_DISPLAY", labelPrintedAt: null });
    await expect(addOpeningBalance(bm, { requestId: rid(), locationId: alx.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1, status: "ON_DISPLAY" }] })).rejects.toThrow(/فرعك/);
    const sales = await makeUser("SALES", "NSR");
    await expect(addOpeningBalance(sales, { requestId: rid(), locationId: nsr.id, rows: [{ pieceSkuId: skus["سرير"]!.id, qty: 1, status: "ON_DISPLAY" }] })).rejects.toThrow();
  });
});

describe("stock card counts a full display set in a showroom", () => {
  it("shows it as a display set, apart from sets in stock", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]], "غرف نوم");
    const nsr = await loc("NSR");
    const wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
    await addOpeningBalance(wh, {
      requestId: rid(),
      locationId: nsr.id,
      rows: [
        { pieceSkuId: skus["سرير"]!.id, qty: 1, status: "ON_DISPLAY" },
        { pieceSkuId: skus["كومود"]!.id, qty: 2, status: "ON_DISPLAY" },
      ],
    });
    const { cards } = await stockCards({ q: variant.sku });
    const card = cards.find((c) => c.variantId === variant.id)!;
    expect(card.setsByLocation[nsr.id]).toBe(0);
    expect(card.displaySetsByLocation[nsr.id]).toBe(1);
  });
});
