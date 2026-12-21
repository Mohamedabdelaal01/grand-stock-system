import { z } from "zod";
import { withTx, type Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { assertCan } from "@/lib/permissions";
import { uuidSchema } from "@/domain/core/validation";
import { divisionCodeForCategory } from "@/domain/factory/divisions";
import { supplierDivisions } from "@/config/company";
import { getSettings } from "@/domain/core/settings";

/** Follow-up 03: a division manager edits only his division's categories, models and variants. */
async function assertCategoryDivision(tx: Tx, actor: Actor, categoryId: string) {
  if (actor.role !== "FACTORY_MANAGER" || !actor.factoryDivisionId) return;
  const c = await tx.category.findUnique({ where: { id: categoryId }, select: { divisionId: true } });
  if (c && c.divisionId !== actor.factoryDivisionId) throw new ForbiddenError("الفئة دي تبع القسم التاني في المصنع");
}
async function assertModelDivision(tx: Tx, actor: Actor, modelId: string) {
  const m = await tx.productModel.findUnique({ where: { id: modelId }, select: { categoryId: true } });
  if (m) await assertCategoryDivision(tx, actor, m.categoryId);
}

const nameSchema = z.string().trim().min(1, { message: "اكتب الاسم" }).max(80);
const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{1,20}$/, { message: "الكود حروف إنجليزي وأرقام بس (من غير مسافات)" });

async function done(tx: Tx, actor: Actor, action: string, type: string, id: string, before: unknown, after: unknown) {
  await audit(tx, actor, action, type, id, before, after);
  await emit(tx, { type: "catalog", ids: [id] });
}

function uniqueGuard(e: unknown, msg: string): never {
  if (typeof e === "object" && e && "code" in e && (e as { code: string }).code === "P2002") throw new DomainError(msg);
  throw e;
}

export const categorySchema = z.object({
  id: uuidSchema.nullish(),
  nameAr: nameSchema,
  sort: z.coerce.number().int().default(0),
  isActive: z.boolean().default(true),
  /** ADMIN only (follow-up 03): which factory division makes this category; affects new requests only. */
  divisionId: uuidSchema.nullish(),
});
export async function saveCategory(actor: Actor, raw: z.input<typeof categorySchema>) {
  assertCan(actor, "catalog.edit");
  const input = categorySchema.parse(raw);
  return withTx(async (tx) => {
    try {
      if (input.divisionId) {
        if (actor.role !== "ADMIN") throw new ForbiddenError("تغيير قسم المصنع للأدمن بس");
        const div = await tx.factoryDivision.findUnique({ where: { id: input.divisionId } });
        if (!div || !div.isActive) throw new DomainError("القسم ده مش موجود");
      }
      if (input.id) {
        const before = await tx.category.findUnique({ where: { id: input.id } });
        if (!before) throw new NotFoundError();
        await assertCategoryDivision(tx, actor, before.id);
        const c = await tx.category.update({
          where: { id: input.id },
          data: { nameAr: input.nameAr, sort: input.sort, isActive: input.isActive, ...(input.divisionId ? { divisionId: input.divisionId } : {}) },
        });
        await done(tx, actor, before.divisionId !== c.divisionId ? "category.division" : "category.update", "category", c.id, before, c);
        return c;
      }
      const fallback = await tx.factoryDivision.findUnique({ where: { code: divisionCodeForCategory(input.nameAr) } });
      const divisionId = input.divisionId ?? (actor.role === "FACTORY_MANAGER" ? actor.factoryDivisionId : null) ?? fallback?.id ?? null;
      const c = await tx.category.create({ data: { nameAr: input.nameAr, sort: input.sort, divisionId } });
      await done(tx, actor, "category.create", "category", c.id, null, c);
      return c;
    } catch (e) {
      uniqueGuard(e, "الفئة دي موجودة قبل كده");
    }
  });
}

export const pieceTypeSchema = z.object({ id: uuidSchema.nullish(), nameAr: nameSchema, isActive: z.boolean().default(true) });
export async function savePieceType(actor: Actor, raw: z.input<typeof pieceTypeSchema>) {
  assertCan(actor, "catalog.edit");
  const input = pieceTypeSchema.parse(raw);
  return withTx(async (tx) => {
    try {
      if (input.id) {
        const before = await tx.pieceType.findUnique({ where: { id: input.id } });
        if (!before) throw new NotFoundError();
        const p = await tx.pieceType.update({ where: { id: input.id }, data: { nameAr: input.nameAr, isActive: input.isActive } });
        await done(tx, actor, "piece_type.update", "piece_type", p.id, before, p);
        return p;
      }
      const p = await tx.pieceType.create({ data: { nameAr: input.nameAr } });
      await done(tx, actor, "piece_type.create", "piece_type", p.id, null, p);
      return p;
    } catch (e) {
      uniqueGuard(e, "نوع القطعة ده موجود قبل كده");
    }
  });
}

export const finishSchema = z.object({ id: uuidSchema.nullish(), code: codeSchema, nameAr: nameSchema, isActive: z.boolean().default(true) });
export async function saveFinish(actor: Actor, raw: z.input<typeof finishSchema>) {
  assertCan(actor, "catalog.edit");
  const input = finishSchema.parse(raw);
  return withTx(async (tx) => {
    try {
      if (input.id) {
        const before = await tx.finish.findUnique({ where: { id: input.id } });
        if (!before) throw new NotFoundError();
        if (before.code !== input.code) throw new DomainError("كود التشطيب مش بيتغير بعد ما يتسجل");
        const f = await tx.finish.update({ where: { id: input.id }, data: { nameAr: input.nameAr, isActive: input.isActive } });
        await done(tx, actor, "finish.update", "finish", f.id, before, f);
        return f;
      }
      const f = await tx.finish.create({ data: { code: input.code, nameAr: input.nameAr } });
      await done(tx, actor, "finish.create", "finish", f.id, null, f);
      return f;
    } catch (e) {
      uniqueGuard(e, "كود التشطيب ده مستخدم");
    }
  });
}

export const modelSchema = z.object({
  id: uuidSchema.nullish(),
  code: codeSchema,
  nameAr: nameSchema,
  categoryId: uuidSchema,
  description: z.string().trim().max(500).nullish(),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .transform((s) => s || null)
    .pipe(z.string().url({ message: "رابط الصورة لازم يبدأ بـ https://" }).startsWith("https://", { message: "رابط الصورة لازم يبدأ بـ https://" }).nullable())
    .nullish(),
  /** DECISIONS 118: the upholstery supplier who makes it ("" / null = picked by hand). */
  defaultSupplier: z
    .string()
    .trim()
    .max(40)
    .transform((s) => s || null)
    .nullish(),
  isActive: z.boolean().default(true),
});

/** The supplier must be on the settings list, and only upholstery models carry one. */
async function cleanDefaultSupplier(tx: Tx, categoryId: string, supplier: string | null | undefined): Promise<string | null | undefined> {
  if (supplier === undefined) return undefined;
  if (!supplier) return null;
  const cat = await tx.category.findUnique({ where: { id: categoryId }, select: { nameAr: true, division: { select: { code: true } } } });
  const code = cat?.division?.code ?? (cat ? divisionCodeForCategory(cat.nameAr) : null);
  if (!code || !(supplierDivisions as readonly string[]).includes(code)) return null;
  if (!(await getSettings(tx)).suppliers.includes(supplier)) throw new DomainError("المورد ده مش في القايمة — الأدمن يزوده من الإعدادات", "UNKNOWN_SUPPLIER");
  return supplier;
}
export async function saveModel(actor: Actor, raw: z.input<typeof modelSchema>) {
  assertCan(actor, "catalog.edit");
  const input = modelSchema.parse(raw);
  return withTx(async (tx) => {
    try {
      await assertCategoryDivision(tx, actor, input.categoryId);
      const supplier = await cleanDefaultSupplier(tx, input.categoryId, input.defaultSupplier);
      if (input.id) {
        const before = await tx.productModel.findUnique({ where: { id: input.id } });
        if (!before) throw new NotFoundError();
        await assertCategoryDivision(tx, actor, before.categoryId);
        if (before.code !== input.code) throw new DomainError("كود الموديل مش بيتغير بعد ما يتسجل");
        const m = await tx.productModel.update({
          where: { id: input.id },
          data: {
            nameAr: input.nameAr, categoryId: input.categoryId, description: input.description ?? null, isActive: input.isActive,
            ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
            ...(supplier !== undefined ? { defaultSupplier: supplier } : {}),
          },
        });
        await done(tx, actor, "model.update", "product_model", m.id, before, m);
        return m;
      }
      const m = await tx.productModel.create({
        data: { code: input.code, nameAr: input.nameAr, categoryId: input.categoryId, description: input.description ?? null, imageUrl: input.imageUrl ?? null, defaultSupplier: supplier ?? null },
      });
      await done(tx, actor, "model.create", "product_model", m.id, null, m);
      return m;
    } catch (e) {
      uniqueGuard(e, "كود الموديل ده مستخدم");
    }
  });
}

export const variantSchema = z.object({
  modelId: uuidSchema,
  finishId: uuidSchema,
  pieces: z
    .array(z.object({ pieceTypeId: uuidSchema, qtyPerSet: z.coerce.number().int().min(1).max(50) }))
    .min(1, { message: "ضيف قطع الطقم" }),
});

/** Create a variant (model + finish) with its set pieces. */
export async function createVariant(actor: Actor, raw: z.input<typeof variantSchema>) {
  assertCan(actor, "catalog.edit");
  const input = variantSchema.parse(raw);
  return withTx(async (tx) => {
    const [model, finish] = await Promise.all([
      tx.productModel.findUnique({ where: { id: input.modelId } }),
      tx.finish.findUnique({ where: { id: input.finishId } }),
    ]);
    if (!model || !finish) throw new NotFoundError();
    await assertCategoryDivision(tx, actor, model.categoryId);
    const exists = await tx.variant.findUnique({ where: { modelId_finishId: { modelId: model.id, finishId: finish.id } } });
    if (exists) throw new DomainError("الموديل ده بالتشطيب ده موجود قبل كده");
    const sku = `${model.code}-${finish.code}`;
    const v = await tx.variant.create({ data: { modelId: model.id, finishId: finish.id, sku } });
    await setPiecesInternal(tx, v.id, sku, input.pieces);
    await done(tx, actor, "variant.create", "variant", v.id, null, { ...v, pieces: input.pieces });
    return v;
  });
}

async function setPiecesInternal(tx: Tx, variantId: string, sku: string, pieces: { pieceTypeId: string; qtyPerSet: number }[]) {
  const seen = new Set<string>();
  for (const p of pieces) {
    if (seen.has(p.pieceTypeId)) throw new DomainError("نوع القطعة متكرر في الطقم");
    seen.add(p.pieceTypeId);
  }
  const existing = await tx.pieceSku.findMany({ where: { variantId } });
  let n = existing.length;
  for (const p of pieces) {
    const ex = existing.find((e) => e.pieceTypeId === p.pieceTypeId);
    if (ex) {
      await tx.pieceSku.update({ where: { id: ex.id }, data: { qtyPerSet: p.qtyPerSet, isActive: true } });
    } else {
      n += 1;
      await tx.pieceSku.create({
        data: { variantId, pieceTypeId: p.pieceTypeId, qtyPerSet: p.qtyPerSet, sku: `${sku}-P${String(n).padStart(2, "0")}` },
      });
    }
  }
  for (const ex of existing) {
    if (!seen.has(ex.pieceTypeId) && ex.isActive) {
      await tx.pieceSku.update({ where: { id: ex.id }, data: { isActive: false } });
    }
  }
}

/** Edit a variant's set pieces (removed pieces are deactivated, never deleted). */
export async function setVariantPieces(actor: Actor, raw: { variantId: string; isActive?: boolean; pieces: { pieceTypeId: string; qtyPerSet: number }[] }) {
  assertCan(actor, "catalog.edit");
  const pieces = variantSchema.shape.pieces.parse(raw.pieces);
  return withTx(async (tx) => {
    const v = await tx.variant.findUnique({ where: { id: raw.variantId }, include: { pieces: true } });
    if (v) await assertModelDivision(tx, actor, v.modelId);
    if (!v) throw new NotFoundError();
    await setPiecesInternal(tx, v.id, v.sku, pieces);
    if (raw.isActive !== undefined) await tx.variant.update({ where: { id: v.id }, data: { isActive: raw.isActive } });
    await done(tx, actor, "variant.pieces", "variant", v.id, { pieces: v.pieces, isActive: v.isActive }, { pieces, isActive: raw.isActive ?? v.isActive });
    return { ok: true };
  });
}

