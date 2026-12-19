import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { keepOnlyModels } from "@/domain/catalog/keep";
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

  it("with a reason, cancels the live units of the models it turns off and drops their labels", async () => {
    const admin = await makeUser("ADMIN");
    const a = await makeVariant([["سرير", 1]]);
    const b = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const keptUnits = await addUnits(a.skus["سرير"]!.id, "WH1", 2);
    const goneUnits = [...(await addUnits(b.skus["سرير"]!.id, "WH1", 1)), ...(await addUnits(b.skus["كومود"]!.id, "NSR", 2, "ON_DISPLAY"))];
    // Everything else active stays on, so this test does not depend on the first one.
    const others = (await prisma.productModel.findMany({ where: { isActive: true, id: { not: b.model.id } }, select: { code: true } })).map((m) => m.code);

    const r = await keepOnlyModels(admin, others, "موديل اتشال من الكتالوج");
    expect(r).toMatchObject({ turnedOff: [b.model.code], voided: 3, inTransit: 0 });
    const units = await prisma.stockUnit.findMany({ where: { id: { in: [...keptUnits, ...goneUnits] } } });
    expect(units.filter((u) => goneUnits.includes(u.id)).every((u) => u.status === "VOID")).toBe(true);
    expect(units.filter((u) => keptUnits.includes(u.id)).every((u) => u.status === "IN_STOCK")).toBe(true);
    expect(await prisma.labelQueue.count({ where: { unitId: { in: goneUnits }, printedAt: null } })).toBe(0);
    expect((await keepOnlyModels(admin, others, "موديل اتشال من الكتالوج")).voided).toBe(0);
    await expect(keepOnlyModels(admin, others, " ")).rejects.toThrow(/سبب/);
  });
});
