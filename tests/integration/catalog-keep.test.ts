import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { keepOnlyModels } from "@/domain/catalog/service";
import { addUnits, makeUser, makeVariant } from "../helpers/fixtures";

describe("keep only the owner's models (DECISIONS 100)", () => {
  it("turns off every other active model, keeps units, audits, and refuses unknown codes", async () => {
    const admin = await makeUser("ADMIN");
    const a = await makeVariant([["سرير", 1]]);
    const b = await makeVariant([["سرير", 1]]);
    const unit = (await addUnits(b.skus["سرير"]!.id, "WH1", 1))[0]!;

    const r = await keepOnlyModels(admin, [a.model.code.toLowerCase()]);
    expect(r.turnedOff).toContain(b.model.code);
    expect(r.turnedOff).not.toContain(a.model.code);
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: a.model.id } })).isActive).toBe(true);
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: b.model.id } })).isActive).toBe(false);
    expect((await prisma.stockUnit.findUniqueOrThrow({ where: { id: unit } })).status).toBe("IN_STOCK");
    expect(await prisma.auditLog.count({ where: { entityType: "product_model", entityId: b.model.id, action: "model.update" } })).toBe(1);

    expect((await keepOnlyModels(admin, [a.model.code])).turnedOff).toEqual([]);
    await expect(keepOnlyModels(admin, ["NO-SUCH-MODEL"])).rejects.toThrow(/مش موجودة/);
    await expect(keepOnlyModels(await makeUser("SALES", "ALX"), [a.model.code])).rejects.toThrow();
  });
});
