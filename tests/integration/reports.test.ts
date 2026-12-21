import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createContractRequest } from "@/domain/contracts/service";
import { reportDoc, reportsFor } from "@/domain/reports";
import { buildReport } from "@/domain/export/excel";
import type { ReportCard, ReportTable } from "@/domain/reports/doc";
import { addUnits, makeUser, makeVariant, rid, inDays } from "../helpers/fixtures";

async function readBook(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

describe("professional reports (DECISIONS 96)", () => {
  // These reports show serials; the labels switch is off by default (DECISIONS 105).
  let restore: unknown;
  beforeAll(async () => {
    restore = (await prisma.appSetting.findUnique({ where: { key: "labelsEnabled" } }))?.value ?? false;
    await prisma.appSetting.upsert({ where: { key: "labelsEnabled" }, create: { key: "labelsEnabled", value: true }, update: { value: true } });
  });
  afterAll(async () => {
    await prisma.appSetting.update({ where: { key: "labelsEnabled" }, data: { value: restore as never } });
  });
  it("stock: full sets, leftovers and held pieces per place; pieces view; same data in the Excel", async () => {
    const ceo = await makeUser("CEO");
    const sales = await makeUser("SALES", "NSR");
    const { variant, model, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(skus["سرير"]!.id, "WH1", 3);
    await addUnits(skus["كومود"]!.id, "WH1", 5);
    await addUnits(skus["سرير"]!.id, "NSR", 1, "ON_DISPLAY");
    await addUnits(skus["كومود"]!.id, "NSR", 2, "ON_DISPLAY");
    await createContractRequest(sales, {
      promisedDeliveryDate: inDays(5), requestId: rid(), contractNumber: `RP-${Date.now()}`, customerName: "آية", customerPhone: "01012345678",
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });

    const doc = await reportDoc(ceo, "stock", { q: model.code });
    expect(doc.view).toBe("sets");
    const card = doc.sections.flatMap((s) => s.items).find((i): i is ReportCard => i.type === "card")!;
    expect(card.title).toContain(model.nameAr);
    const wh = card.lines.find((l) => l.place === "المخزن الرئيسي")!;
    // 3 beds + 5 nightstands, one set held for the contract: 2 beds + 3 nightstands free = 1 full set + 1 + 1.
    expect(wh.headline).toBe("طقم كامل متاح");
    expect(wh.groups.find((g) => g.key === "free")!.text).toBe("سرير 1، كومود 1");
    expect(wh.groups.find((g) => g.key === "held")!.text).toBe("سرير 1، كومود 2");
    const nsr = card.lines.find((l) => l.place !== "المخزن الرئيسي")!;
    expect(nsr.headline).toBe("مفيش طقم كامل متاح");
    expect(nsr.groups.find((g) => g.key === "display")!.text).toBe("طقم كامل");
    expect(doc.tiles[0]).toMatchObject({ label: "كل القطع", value: 11 });
    expect(doc.tiles.find((t) => t.label === "أطقم كاملة متاحة")!.value).toBe(1);

    const held = await reportDoc(ceo, "stock", { q: model.code, show: "held" });
    expect(held.tiles[0]!.value).toBe(11);
    expect(held.extraSheets[0]!.rows).toHaveLength(3);

    const pieces = await reportDoc(ceo, "stock", { q: model.code, view: "pieces" });
    const table = pieces.sections[0]!.items[0] as ReportTable;
    const bed = table.rows.find((r) => r.cells.piece === "سرير")!;
    expect(bed.cells).toMatchObject({ free: 2, held: 1, display: 1, total: 4 });
    expect(bed.details!.map((d) => d.label)).toContain("المخزن الرئيسي · متاح");
    expect(table.totals).toMatchObject({ total: 11 });

    const wb = await readBook(await buildReport(ceo, "stock", { q: model.code }));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["المخزون", "السيريالات"]);
    const ws = wb.worksheets[0]!;
    expect(ws.views[0]).toMatchObject({ rightToLeft: true });
    expect(String(ws.getCell(1, 1).value)).toBe("تقرير المخزون");
    const texts: string[] = [];
    ws.eachRow((row) => row.eachCell((c) => texts.push(typeof c.value === "object" && c.value && "richText" in c.value ? c.value.richText.map((t) => t.text).join("") : String(c.value))));
    expect(texts).toEqual(expect.arrayContaining(["طقم كامل متاح", "سرير 1، كومود 1", "أطقم كاملة متاحة"]));
    expect(wb.worksheets[1]!.rowCount).toBe(5 + 11);
    expect(await prisma.auditLog.count({ where: { action: "export.report", userId: ceo.id } })).toBe(1);
  });

  it("stock is scoped: a branch manager sees only his showroom; factory has no stock report", async () => {
    const { model, skus } = await makeVariant([["سرير", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 2);
    await addUnits(skus["سرير"]!.id, "FSL", 1, "ON_DISPLAY");
    const bm = await makeUser("BRANCH_MANAGER", "FSL");
    const doc = await reportDoc(bm, "stock", { q: model.code, loc: (await prisma.location.findUniqueOrThrow({ where: { code: "WH1" } })).id });
    const card = doc.sections[0]!.items[0] as ReportCard;
    expect(card.lines.map((l) => l.place)).toHaveLength(1);
    expect(doc.tiles[0]!.value).toBe(1);
    expect(doc.filters.some((f) => f.name === "loc")).toBe(false);
    const factory = await makeUser("FACTORY_MANAGER");
    expect(reportsFor(factory)).toEqual(["production", "suppliers"]);
    await expect(reportDoc(factory, "stock")).rejects.toThrow();
  });

  it("contracts, production, transfers and counts build for the CEO in both views", async () => {
    const ceo = await makeUser("CEO");
    const sales = await makeUser("SALES", "ALX");
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    const number = `RC-${Date.now()}`;
    await createContractRequest(sales, {
      promisedDeliveryDate: inDays(5), requestId: rid(), contractNumber: number, customerName: "كريم", customerPhone: "01012345678",
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    const list = await reportDoc(ceo, "contracts", { q: number });
    const row = (list.sections[0]!.items[0] as ReportTable).rows[0]!;
    expect(row.cells.st).toMatchObject({ text: "مستني موافقة" });
    expect(list.tiles.find((t) => t.label === "مستني موافقة")!.value).toBe(1);
    const byBranch = await reportDoc(ceo, "contracts", { q: number, view: "branches" });
    expect((byBranch.sections[0]!.items[0] as ReportTable).rows[0]!.cells).toMatchObject({ all: 1, waiting: 1 });
    for (const kind of ["production", "transfers", "counts"] as const)
      for (const view of ["list", kind === "production" ? "models" : "places"]) {
        const d = await reportDoc(ceo, kind, { view, from: "2020-01-01", to: "2099-12-31" });
        expect(d.view).toBe(view);
        await readBook(await buildReport(ceo, kind, { view }));
      }
    const bm = await makeUser("BRANCH_MANAGER", "FSL");
    const mine = await reportDoc(bm, "contracts", { q: number });
    expect(mine.sections).toHaveLength(0);
  });
});
