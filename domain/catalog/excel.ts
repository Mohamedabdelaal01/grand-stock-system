import ExcelJS from "exceljs";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { normalizeDigits } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { buildWorkbook } from "@/domain/export/excel";
import { addOpeningBalance } from "@/domain/stock/service";
import { divisionCodeForCategory } from "@/domain/factory/divisions";

const CATALOG_COLS = [
  { header: "كود الموديل", key: "modelCode" },
  { header: "اسم الموديل", key: "modelName", width: 22 },
  { header: "الفئة", key: "category" },
  { header: "كود التشطيب", key: "finishCode" },
  { header: "اسم التشطيب", key: "finishName" },
  { header: "القطعة", key: "piece", width: 20 },
  { header: "العدد في الطقم", key: "qty" },
  { header: "رابط الصورة (اختياري)", key: "imageUrl", width: 40 },
];

/** Catalog as one row per (model, finish, piece). The same layout is accepted by import. */
export async function exportCatalog(actor: Actor): Promise<Buffer> {
  assertCan(actor, "catalog.view");
  const skus = await prisma.pieceSku.findMany({
    where: { isActive: true, variant: { isActive: true, model: { isActive: true } } },
    include: { pieceType: true, variant: { include: { finish: true, model: { include: { category: true } } } } },
    orderBy: { sku: "asc" },
  });
  return buildWorkbook([
    {
      name: "الكتالوج",
      columns: CATALOG_COLS,
      rows: skus.map((s) => ({
        modelCode: s.variant.model.code, modelName: s.variant.model.nameAr, category: s.variant.model.category.nameAr,
        finishCode: s.variant.finish.code, finishName: s.variant.finish.nameAr, piece: s.pieceType.nameAr, qty: s.qtyPerSet,
        imageUrl: s.variant.model.imageUrl ?? "",
      })),
    },
  ]);
}

/** Opening-balance template: every active SKU with an empty quantity column. */
export async function openingTemplate(actor: Actor): Promise<Buffer> {
  assertCan(actor, "units.add");
  const skus = await prisma.pieceSku.findMany({
    where: { isActive: true, variant: { isActive: true } },
    include: { pieceType: true, variant: { include: { finish: true, model: true } } },
    orderBy: { sku: "asc" },
  });
  return buildWorkbook([
    {
      name: "رصيد افتتاحي",
      columns: [
        { header: "الكود", key: "sku", width: 24 },
        { header: "الموديل", key: "m", width: 20 },
        { header: "التشطيب", key: "f" },
        { header: "القطعة", key: "p", width: 20 },
        { header: "الكمية", key: "q" },
        { header: "الحالة (سليمة / تالفة) — في المعارض السليمة بتتسجل معروضة", key: "s", width: 44 },
      ],
      rows: skus.map((s) => ({ sku: s.sku, m: s.variant.model.nameAr, f: s.variant.finish.nameAr, p: s.pieceType.nameAr, q: null, s: "سليمة" })),
    },
  ]);
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return String(v.result ?? "");
  }
  return normalizeDigits(String(v)).trim();
}

async function readRows(file: Buffer, minCols: number): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer);
  } catch {
    throw new DomainError("الملف ده مش Excel (xlsx) سليم");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new DomainError("الملف فاضي");
  const rows: string[][] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const cells = Array.from({ length: Math.max(minCols, row.cellCount) }, (_, i) => cellText(row.getCell(i + 1).value));
    if (cells.some((c) => c)) rows.push(cells);
  });
  if (rows.length > 5000) throw new DomainError("الملف كبير — أقصى حاجة 5000 سطر");
  return rows;
}

export interface ImportResult {
  ok: boolean;
  errors: string[];
  summary?: Record<string, number>;
}

/**
 * Catalog import: validates every row first; nothing is written if any row is wrong. Creates
 * missing categories, finishes, models, piece types and variants; sets each variant's set pieces
 * to exactly the rows given for it. Never deletes anything.
 */
export async function importCatalog(actor: Actor, file: Buffer): Promise<ImportResult> {
  assertCan(actor, "catalog.edit");
  const rows = await readRows(file, 8);
  const errors: string[] = [];
  const parsed = rows.map((r, i) => {
    const [modelCode, modelName, category, finishCode, finishName, piece, qtyS, imageUrl] = r.map((x) => x.trim());
    const line = i + 2;
    const qty = Number(qtyS || "1");
    if (!/^[A-Z0-9-]{1,20}$/i.test(modelCode ?? "")) errors.push(`سطر ${line}: كود الموديل لازم حروف إنجليزي وأرقام`);
    if (!/^[A-Z0-9-]{1,20}$/i.test(finishCode ?? "")) errors.push(`سطر ${line}: كود التشطيب لازم حروف إنجليزي وأرقام`);
    if (!modelName) errors.push(`سطر ${line}: اسم الموديل فاضي`);
    if (!category) errors.push(`سطر ${line}: الفئة فاضية`);
    if (!finishName) errors.push(`سطر ${line}: اسم التشطيب فاضي`);
    if (!piece) errors.push(`سطر ${line}: القطعة فاضية`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) errors.push(`سطر ${line}: العدد في الطقم لازم من 1 لـ 50`);
    if (imageUrl && (!/^https:\/\/\S+$/.test(imageUrl) || imageUrl.length > 500)) errors.push(`سطر ${line}: رابط الصورة لازم يبدأ بـ https://`);
    return {
      modelCode: (modelCode ?? "").toUpperCase(), modelName: modelName ?? "", category: category ?? "", finishCode: (finishCode ?? "").toUpperCase(),
      finishName: finishName ?? "", piece: piece ?? "", qty, imageUrl: imageUrl || null,
    };
  });
  if (!parsed.length) errors.push("الملف مفيهوش سطور");
  const seen = new Set<string>();
  parsed.forEach((p, i) => {
    const k = `${p.modelCode}|${p.finishCode}|${p.piece}`;
    if (seen.has(k)) errors.push(`سطر ${i + 2}: القطعة دي متكررة لنفس الموديل والتشطيب`);
    seen.add(k);
  });
  if (errors.length) return { ok: false, errors: errors.slice(0, 50) };

  const summary = { categories: 0, finishes: 0, models: 0, pieceTypes: 0, variants: 0, pieces: 0, images: 0, renamed: 0, counts: 0 };
  await withTx(
    async (tx) => {
      const catId = new Map<string, string>();
      const finId = new Map<string, string>();
      const modId = new Map<string, string>();
      const ptId = new Map<string, string>();
      for (const p of parsed) {
        if (!catId.has(p.category)) {
          let c = await tx.category.findUnique({ where: { nameAr: p.category } });
          if (!c) {
            const div = await tx.factoryDivision.findUnique({ where: { code: divisionCodeForCategory(p.category) } });
            c = await tx.category.create({ data: { nameAr: p.category, divisionId: div?.id ?? null } });
            summary.categories++;
          }
          catId.set(p.category, c.id);
        }
        if (!finId.has(p.finishCode)) {
          let f = await tx.finish.findUnique({ where: { code: p.finishCode } });
          if (!f) { f = await tx.finish.create({ data: { code: p.finishCode, nameAr: p.finishName } }); summary.finishes++; }
          else if (f.nameAr !== p.finishName) {
            // A finish's display name follows the file (e.g. "قياسي" → "استاندر"); its code never changes.
            f = await tx.finish.update({ where: { id: f.id }, data: { nameAr: p.finishName } });
            summary.renamed++;
          }
          finId.set(p.finishCode, f.id);
        }
        if (!modId.has(p.modelCode)) {
          let m = await tx.productModel.findUnique({ where: { code: p.modelCode } });
          if (!m) {
            m = await tx.productModel.create({ data: { code: p.modelCode, nameAr: p.modelName, categoryId: catId.get(p.category)!, imageUrl: p.imageUrl } });
            summary.models++;
          } else if (p.imageUrl && m.imageUrl !== p.imageUrl) {
            // The only field an import changes on an existing model: its picture (re-import after adding images).
            await tx.productModel.update({ where: { id: m.id }, data: { imageUrl: p.imageUrl } });
            summary.images++;
          }
          modId.set(p.modelCode, m.id);
        }
        if (!ptId.has(p.piece)) {
          let t = await tx.pieceType.findUnique({ where: { nameAr: p.piece } });
          if (!t) { t = await tx.pieceType.create({ data: { nameAr: p.piece } }); summary.pieceTypes++; }
          ptId.set(p.piece, t.id);
        }
      }
      const groups = new Map<string, typeof parsed>();
      for (const p of parsed) groups.set(`${p.modelCode}|${p.finishCode}`, [...(groups.get(`${p.modelCode}|${p.finishCode}`) ?? []), p]);
      for (const [key, items] of groups) {
        const [mc, fc] = key.split("|") as [string, string];
        const modelId = modId.get(mc)!;
        const finishId = finId.get(fc)!;
        let v = await tx.variant.findUnique({ where: { modelId_finishId: { modelId, finishId } } });
        if (!v) { v = await tx.variant.create({ data: { modelId, finishId, sku: `${mc}-${fc}` } }); summary.variants++; }
        const existing = await tx.pieceSku.findMany({ where: { variantId: v.id } });
        let n = existing.length;
        const want = new Set<string>();
        for (const it of items) {
          const pieceTypeId = ptId.get(it.piece)!;
          want.add(pieceTypeId);
          const ex = existing.find((e) => e.pieceTypeId === pieceTypeId);
          if (ex) {
            // A set's count follows the file (e.g. a dining room with 2 نيش); counted so the admin sees it.
            if (ex.qtyPerSet !== it.qty || !ex.isActive) {
              await tx.pieceSku.update({ where: { id: ex.id }, data: { qtyPerSet: it.qty, isActive: true } });
              summary.counts++;
            }
          }
          else {
            n++;
            await tx.pieceSku.create({ data: { variantId: v.id, pieceTypeId, qtyPerSet: it.qty, sku: `${v.sku}-P${String(n).padStart(2, "0")}` } });
            summary.pieces++;
          }
        }
        for (const ex of existing) if (!want.has(ex.pieceTypeId) && ex.isActive) await tx.pieceSku.update({ where: { id: ex.id }, data: { isActive: false } });
      }
      await audit(tx, actor, "catalog.import", "catalog", null, null, { rows: parsed.length, ...summary });
      await emit(tx, { type: "catalog" });
    },
    { timeoutMs: 120_000 },
  );
  return { ok: true, errors: [], summary };
}

const STATUS_IN: Record<string, "IN_STOCK" | "ON_DISPLAY" | "DAMAGED"> = {
  "": "IN_STOCK", "سليمة": "IN_STOCK", "سليم": "IN_STOCK", "in_stock": "IN_STOCK",
  "معروضة": "ON_DISPLAY", "معروض": "ON_DISPLAY", "on_display": "ON_DISPLAY",
  "تالفة": "DAMAGED", "تالف": "DAMAGED", "damaged": "DAMAGED",
};

/** Opening balance from the template (columns: code, …, qty, status). Rows with qty 0/empty are skipped. */
export async function importOpeningBalance(actor: Actor, input: { requestId: string; locationId: string; file: Buffer }) {
  assertCan(actor, "units.add");
  const rows = await readRows(input.file, 6);
  const errors: string[] = [];
  const skus = await prisma.pieceSku.findMany({ where: { isActive: true }, select: { id: true, sku: true } });
  const bySku = new Map(skus.map((s) => [s.sku.toUpperCase(), s.id]));
  const lines: { pieceSkuId: string; qty: number; status: "IN_STOCK" | "ON_DISPLAY" | "DAMAGED" }[] = [];
  rows.forEach((r, i) => {
    const code = (r[0] ?? "").toUpperCase();
    const qty = Number(r[4] || "0");
    const st = STATUS_IN[(r[5] ?? "").toLowerCase()];
    if (!qty) return;
    if (!bySku.has(code)) errors.push(`سطر ${i + 2}: الكود ${code || "(فاضي)"} مش في الكتالوج`);
    if (!Number.isInteger(qty) || qty < 0 || qty > 500) errors.push(`سطر ${i + 2}: الكمية لازم رقم من 0 لـ 500`);
    if (!st) errors.push(`سطر ${i + 2}: الحالة لازم سليمة أو تالفة`);
    if (bySku.has(code) && st && Number.isInteger(qty) && qty > 0) lines.push({ pieceSkuId: bySku.get(code)!, qty, status: st });
  });
  if (!lines.length && !errors.length) errors.push("مفيش ولا سطر فيه كمية");
  if (lines.length > 200) errors.push("أقصى حاجة 200 سطر فيهم كمية في الملف الواحد — قسّم الملف");
  if (errors.length) return { ok: false as const, errors: errors.slice(0, 50) };
  const r = await addOpeningBalance(actor, { requestId: input.requestId, locationId: input.locationId, rows: lines });
  return { ok: true as const, errors: [], result: r };
}
