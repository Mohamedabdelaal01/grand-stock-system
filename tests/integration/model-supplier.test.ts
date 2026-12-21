import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createProductionRequest } from "@/domain/production/service";
import { saveModel } from "@/domain/catalog/service";
import { loc, makeUser, makeVariant, rid } from "../helpers/fixtures";

/** Owner 2026-12-21 (DECISIONS 118): each upholstery model is made by one supplier. */
let bm: Actor, admin: Actor;

beforeAll(async () => {
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  admin = await makeUser("ADMIN");
});

async function stockRequest(v: Awaited<ReturnType<typeof makeVariant>>) {
  const [name] = Object.keys(v.skus);
  return createProductionRequest(bm, {
    requestId: rid(),
    purpose: "STOCK",
    variantId: v.variant.id,
    destinationLocationId: (await loc("WH1")).id,
    lines: [{ pieceSkuId: v.skus[name!]!.id, qty: 1 }],
  });
}

const modelInput = (v: Awaited<ReturnType<typeof makeVariant>>, defaultSupplier: string | null) => ({
  id: v.model.id,
  code: v.model.code,
  nameAr: v.model.nameAr,
  categoryId: v.model.categoryId,
  defaultSupplier,
});

describe("the supplier who makes a model", () => {
  it("a new upholstery request starts with the model's supplier; none set → none picked", async () => {
    const v = await makeVariant([["كنبة 3", 1], ["فوتيه", 2]], "انتريهات");
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: (await stockRequest(v)).id } })).supplier).toBeNull();
    await saveModel(admin, modelInput(v, "عهد"));
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: v.model.id } })).defaultSupplier).toBe("عهد");
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: (await stockRequest(v)).id } })).supplier).toBe("عهد");
    // Back to "picked by hand".
    await saveModel(admin, modelInput(v, ""));
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: v.model.id } })).defaultSupplier).toBeNull();
    // Saving without the field keeps it as it is.
    await saveModel(admin, modelInput(v, "ايوب"));
    await saveModel(admin, { ...modelInput(v, null), defaultSupplier: undefined });
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: v.model.id } })).defaultSupplier).toBe("ايوب");
  });

  it("only suppliers on the list, and only upholstery models carry one", async () => {
    const sofa = await makeVariant([["كنبة 3", 1]], "ركنات");
    await expect(saveModel(admin, modelInput(sofa, "مش موجود"))).rejects.toThrow(/مش في القايمة/);
    const bed = await makeVariant();
    await saveModel(admin, modelInput(bed, "عهد"));
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: bed.model.id } })).defaultSupplier).toBeNull();
    await prisma.productModel.update({ where: { id: bed.model.id }, data: { defaultSupplier: "عهد" } });
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: (await stockRequest(bed)).id } })).supplier).toBeNull();
  });
});
