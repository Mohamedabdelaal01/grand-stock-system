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
    // A set's count follows the file (a dining room with 2 نيش); the same file again changes nothing.
    const twice = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "استاندر", "كنبة 3", 2, url]]));
    expect(twice).toMatchObject({ ok: true, summary: { counts: 1, pieces: 0 } });
    expect((await prisma.pieceSku.findFirstOrThrow({ where: { variant: { model: { code } } } })).qtyPerSet).toBe(2);
    const again2 = await importCatalog(admin, await xlsx([HEADER, [code, "انتريه تجربة", "انتريهات", "STD", "استاندر", "كنبة 3", 2, url]]));
    expect(again2).toMatchObject({ ok: true, summary: { counts: 0 } });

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

describe("custom colours", () => {
  it("creates one variant per model + colour with the standard set, reuses it, and keeps stock per colour", async () => {
    const sales = await makeUser("SALES", "NSR");
    const { model, variant: std, finish: stdFinish } = await makeVariant([["كنبة 3", 1], ["كنبة 2", 1], ["فوتيه", 2]], "انتريهات");
    const color = `${Math.floor(Math.random() * 9000) + 1000}`;
    const [v] = await resolveColorVariants(sales, { modelId: model.id, colors: [` ${color} `] });
    // A plain code is the first version's single "لون <code>" (kept so its finishes stay the same).
    expect(v).toMatchObject({ color: `CLR:${color}`, finishName: `لون ${color}`, sku: `${model.code}-C-${color}` });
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

  it("builds a colour from parts per piece (تنجيد / قشرة / دهان), in any category, the same whatever the order", async () => {
    const sales = await makeUser("SALES", "NSR");
    const { model: bedroom, variant: std } = await makeVariant([["سرير", 1], ["كومود", 2]], "غرف نوم");
    const [bed] = await resolveColorVariants(sales, { modelId: bedroom.id, colors: [[{ type: "UPH", code: "512" }, { type: "VEN", code: "w 12" }]] });
    expect(bed).toMatchObject({ color: "UPH:512|VEN:W-12", finishName: "تنجيد 512 · قشرة W-12" });
    expect(bed!.sku).toMatch(new RegExp(`^${bedroom.code}-C-[0-9A-F]{10}$`));
    expect(bed!.id).not.toBe(std.id);
    expect(bed!.pieces.map((p) => [p.name, p.qtyPerSet]).sort()).toEqual([["سرير", 1], ["كومود", 2]]);
    // Same parts in another order / with Arabic digits → the same variant.
    const [again] = await resolveColorVariants(sales, { modelId: bedroom.id, colors: [[{ type: "VEN", code: "W 12" }, { type: "UPH", code: "٥١٢" }]] });
    expect(again!.id).toBe(bed!.id);
    // The nightstands in a paint colour only: another variant; two colours in one call.
    const both = await resolveColorVariants(sales, {
      modelId: bedroom.id,
      colors: [[{ type: "PNT", code: "7" }], [{ type: "UPH", code: "512" }, { type: "VEN", code: "W-12" }]],
    });
    expect(both.map((x) => x.finishName)).toEqual(["دهان 7", "تنجيد 512 · قشرة W-12"]);
    expect(both[1]!.id).toBe(bed!.id);
    expect(await prisma.variant.count({ where: { modelId: bedroom.id } })).toBe(3);
  });

  it("refuses bad codes, unknown colours on contracts, and roles outside each purpose", async () => {
    const sales = await makeUser("SALES", "NSR");
    const { model: corner } = await makeVariant([["ركنة", 1]], "ركنات");
    await expect(resolveColorVariants(sales, { modelId: corner.id, colors: ["512 أحمر"] })).rejects.toThrow();
    await expect(resolveColorVariants(sales, { modelId: corner.id, colors: [[{ type: "UPH", code: "" }]] })).rejects.toThrow();
    await expect(resolveColorVariants(sales, { modelId: corner.id, colors: [""] })).rejects.toThrow(/كود اللون/);
    const wh = await makeUser("WAREHOUSE_MANAGER");
    await expect(resolveColorVariants(wh, { modelId: corner.id, colors: ["512"] })).rejects.toThrow();
    await expect(resolveColorVariants(sales, { modelId: corner.id, colors: ["512"], purpose: "stock" })).rejects.toThrow();
    await expect(resolveColorVariants(sales, { modelId: corner.id, colors: ["512"], purpose: "production" })).rejects.toThrow();
    const ok = await resolveColorVariants(sales, { modelId: corner.id, colors: ["a-12", "A-12", "77"] });
    expect(ok.map((x) => x.color)).toEqual(["CLR:A-12", "CLR:77"]);
  });

  it("lets the warehouse record an unknown colour and a branch manager ask the factory for a colour", async () => {
    const wh = await makeUser("WAREHOUSE_MANAGER");
    const { model } = await makeVariant([["سرير", 1]], "غرف نوم");
    const [other] = await resolveColorVariants(wh, { modelId: model.id, colors: [""], purpose: "stock" });
    expect(other).toMatchObject({ color: "", finishName: "لون مختلف (من غير كود)", sku: `${model.code}-X-OTHER` });
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const [v] = await resolveColorVariants(bm, { modelId: model.id, colors: [[{ type: "PNT", code: "90" }]], purpose: "production" });
    expect(v!.finishName).toBe("دهان 90");
    await expect(resolveColorVariants(bm, { modelId: model.id, colors: [""], purpose: "production" })).rejects.toThrow(/كود اللون/);
  });

  it("marks custom-colour and reshapeable-set categories in the catalog tree", async () => {
    const tree = await catalogTree();
    const cat = (n: string) => tree.categories.find((c) => c.name === n);
    for (const n of ["انتريهات", "ركنات", "غرف نوم"]) expect(cat(n)?.customColor).toBe(true);
    expect(cat("انتريهات")).toMatchObject({ adjustableSet: true, uph: true });
    expect(cat("غرف نوم")).toMatchObject({ adjustableSet: true, uph: false });
    expect(cat("غرف سفرة")).toMatchObject({ adjustableSet: false, uph: false });
  });
});
