import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { importCatalog } from "@/domain/catalog/excel";
import { resolveColorVariants } from "@/domain/catalog/colors";
import { saveModel } from "@/domain/catalog/service";
import { createContractRequest } from "@/domain/contracts/service";
import { catalogTree } from "@/domain/queries/catalog";
import { inDays, makeUser, makeVariant, rid } from "../helpers/fixtures";

async function xlsx(rows: (string | number | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("s");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const HEADER = ["كود الموديل", "اسم الموديل", "الفئة", "كود التشطيب", "اسم التشطيب", "القطعة", "العدد في الطقم", "رابط الصورة"];
const uniq = () => Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1e4);

describe("model pictures", () => {
  it("imports the picture with the model, sets it on re-import, and rejects non-https links", async () => {
    const admin = await makeUser("ADMIN");
    const code = `IMG${uniq()}`.slice(0, 20);
    const url = "https://cdn.shopify.com/s/files/1/0823/9202/3074/files/grand-living-paris.jpg";
    const first = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "قياسي", "كنبة 3", 1, null]]));
    expect(first).toMatchObject({ ok: true, summary: { models: 1, images: 0 } });
    const again = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "قياسي", "كنبة 3", 1, url]]));
    expect(again).toMatchObject({ ok: true, summary: { models: 0, pieces: 0, images: 1 } });
    expect((await prisma.productModel.findUniqueOrThrow({ where: { code } })).imageUrl).toBe(url);
    const same = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "قياسي", "كنبة 3", 1, url]]));
    expect(same).toMatchObject({ ok: true, summary: { images: 0, renamed: 0 } });
    // The finish's name follows the file; its code stays.
    const renamed = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "استاندر", "كنبة 3", 1, url]]));
    expect(renamed).toMatchObject({ ok: true, summary: { renamed: 1, finishes: 0, variants: 0 } });
    expect((await prisma.finish.findUniqueOrThrow({ where: { code: "STD" } })).nameAr).toBe("استاندر");

    const bad = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "قياسي", "كنبة 3", 1, "http://x.com/a.jpg"]]));
    expect(bad.ok).toBe(false);
    expect(bad.errors[0]).toMatch(/https/);

    const tree = await catalogTree();
    expect(tree.models.find((m) => m.code === code)?.imageUrl).toBe(url);
  });

  it("saves, clears and validates the picture link from the model form", async () => {
    const admin = await makeUser("ADMIN");
    const { model } = await makeVariant([["سرير", 1]]);
    const base = { id: model.id, code: model.code, nameAr: model.nameAr, categoryId: model.categoryId };
    await saveModel(admin, { ...base, imageUrl: "https://example.com/a.jpg" });
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: model.id } })).imageUrl).toBe("https://example.com/a.jpg");
    await saveModel(admin, { ...base, description: "x" });
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: model.id } })).imageUrl).toBe("https://example.com/a.jpg");
    await saveModel(admin, { ...base, imageUrl: "" });
    expect((await prisma.productModel.findUniqueOrThrow({ where: { id: model.id } })).imageUrl).toBeNull();
    await expect(saveModel(admin, { ...base, imageUrl: "ftp://x" })).rejects.toThrow();
  });
});

describe("custom colours for انتريهات and ركنات", () => {
  it("creates one variant per model + colour with the standard set, reuses it, and keeps stock per colour", async () => {
    const sales = await makeUser("SALES", "NSR");
    const { model, variant: std, finish: stdFinish } = await makeVariant([["كنبة 3", 1], ["كنبة 2", 1], ["فوتيه", 2]], "انتريهات");
    const color = `${Math.floor(Math.random() * 9000) + 1000}`;
    const [v] = await resolveColorVariants(sales, { modelId: model.id, colors: [` ${color} `] });
    expect(v).toMatchObject({ color, finishName: `لون ${color}`, sku: `${model.code}-C-${color}` });
    expect(v!.id).not.toBe(std.id);
    expect(v!.pieces.map((p) => [p.name, p.qtyPerSet]).sort()).toEqual([["فوتيه", 2], ["كنبة 2", 1], ["كنبة 3", 1]]);

    // Same colour again (Arabic-Indic digits too) → same variant, nothing new.
    const arabic = color.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!);
    const [again] = await resolveColorVariants(sales, { modelId: model.id, colors: [arabic] });
    expect(again!.id).toBe(v!.id);
    expect(await prisma.variant.count({ where: { modelId: model.id } })).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: "variant.color", entityId: v!.id } })).toBe(1);

    // A contract with the standard sofa and the armchairs in the colour: two lines, both short.
    const stdSofa = await prisma.pieceSku.findFirstOrThrow({ where: { variantId: std.id, pieceType: { nameAr: "كنبة 3" } } });
    const res = await createContractRequest(sales, {
      requestId: rid(), contractNumber: `CLR-${uniq()}`, customerName: "منى", customerPhone: "01012345678", promisedDeliveryDate: inDays(30),
      lines: [
        { variantId: std.id, kind: "PIECE", pieceSkuId: stdSofa.id, qty: 1 },
        { variantId: v!.id, kind: "PIECE", pieceSkuId: v!.pieces.find((p) => p.name === "فوتيه")!.id, qty: 2 },
      ],
    });
    const reqs = await prisma.contractRequirement.findMany({ where: { contractId: res.contractId }, include: { pieceSku: { include: { variant: { include: { finish: true } } } } } });
    expect(reqs.map((r) => r.pieceSku.variant.finish.nameAr).sort()).toEqual([`لون ${color}`, stdFinish.nameAr].sort());
  });

  it("refuses custom colours outside the UPH division, bad codes, and roles that can't register contracts", async () => {
    const sales = await makeUser("SALES", "NSR");
    const { model: bedroom } = await makeVariant([["سرير", 1]], "غرف نوم");
    await expect(resolveColorVariants(sales, { modelId: bedroom.id, colors: ["512"] })).rejects.toThrow(/التشطيبات المسجلة/);
    const { model: corner } = await makeVariant([["ركنة", 1]], "ركنات");
    await expect(resolveColorVariants(sales, { modelId: corner.id, colors: ["512 أحمر"] })).rejects.toThrow();
    const wh = await makeUser("WAREHOUSE_MANAGER");
    await expect(resolveColorVariants(wh, { modelId: corner.id, colors: ["512"] })).rejects.toThrow();
    const ok = await resolveColorVariants(sales, { modelId: corner.id, colors: ["a-12", "A-12", "77"] });
    expect(ok.map((x) => x.color)).toEqual(["A-12", "77"]);
  });

  it("marks custom-colour categories in the catalog tree", async () => {
    const tree = await catalogTree();
    const flag = (n: string) => tree.categories.find((c) => c.name === n)?.customColor;
    expect(flag("انتريهات")).toBe(true);
    expect(flag("ركنات")).toBe(true);
    expect(flag("غرف نوم")).toBe(false);
  });
});
