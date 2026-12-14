import { z } from "zod";
import { withTx, type Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { normalizeDigits, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { customColorDivisions, standardFinish } from "@/config/company";
import { divisionCodeForCategory } from "@/domain/factory/divisions";

/**
 * Colour codes the salesperson types for انتريهات and ركنات ("لون خاص"). A colour is stored as a
 * finish (code C-<colour>) so stock, holds, shortages and production requests stay per colour
 * with no special cases: a piece in colour 512 is a different SKU from the standard one.
 */
export const colorCodeSchema = z
  .string()
  .transform((s) => normalizeDigits(s).trim().toUpperCase().replace(/\s+/g, "-"))
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,14}$/, { message: "كود اللون حروف إنجليزي وأرقام بس (لحد 15)" }));

export const colorFinishCode = (color: string) => `C-${color}`;
export const colorFinishName = (color: string) => `لون ${color}`;

/** Whether models of this category may be sold in a custom colour (by the category's division). */
export function allowsCustomColor(category: { nameAr: string; division?: { code: string } | null }) {
  const code = category.division?.code ?? divisionCodeForCategory(category.nameAr);
  return (customColorDivisions as readonly string[]).includes(code);
}

const resolveSchema = z.object({
  modelId: uuidSchema,
  colors: z.array(colorCodeSchema).min(1).max(20),
});

export interface ColorVariant {
  color: string;
  id: string;
  modelId: string;
  finishName: string;
  sku: string;
  pieces: { id: string; name: string; qtyPerSet: number }[];
}

/** The variant whose set pieces a new colour copies: the standard finish, else the oldest active one. */
async function referenceVariant(tx: Tx, modelId: string) {
  const variants = await tx.variant.findMany({
    where: { modelId, isActive: true },
    include: { finish: true, pieces: { where: { isActive: true } } },
    orderBy: { sku: "asc" },
  });
  const withPieces = variants.filter((v) => v.pieces.length);
  return withPieces.find((v) => v.finish.code === standardFinish.code) ?? withPieces.find((v) => !v.finish.code.startsWith("C-")) ?? withPieces[0] ?? null;
}

/**
 * Find or create the variant of a model in each typed colour (contract form, "ضيف للعقد").
 * Idempotent: the same model + colour always returns the same variant. New colour variants get the
 * standard variant's set pieces. Only for models whose category allows custom colours.
 */
export async function resolveColorVariants(actor: Actor, raw: z.input<typeof resolveSchema>): Promise<ColorVariant[]> {
  assertCan(actor, "contract.create");
  const input = resolveSchema.parse(raw);
  const colors = [...new Set(input.colors)];
  return withTx(async (tx) => {
    const model = await tx.productModel.findUnique({ where: { id: input.modelId }, include: { category: { include: { division: true } } } });
    if (!model || !model.isActive) throw new NotFoundError("الموديل ده مش موجود");
    if (!allowsCustomColor(model.category)) throw new DomainError("الموديل ده بيتباع بالتشطيبات المسجلة بس");
    const out: ColorVariant[] = [];
    let ref: Awaited<ReturnType<typeof referenceVariant>> | undefined;
    for (const color of colors) {
      const code = colorFinishCode(color);
      let finish = await tx.finish.findUnique({ where: { code } });
      if (!finish) {
        finish = await tx.finish.create({ data: { code, nameAr: colorFinishName(color) } });
        await audit(tx, actor, "finish.create", "finish", finish.id, null, finish);
      } else if (!finish.isActive) throw new DomainError(`اللون ${color} موقوف — كلّم المخزن`);
      let variant = await tx.variant.findUnique({ where: { modelId_finishId: { modelId: model.id, finishId: finish.id } } });
      if (!variant) {
        ref ??= await referenceVariant(tx, model.id);
        if (!ref) throw new DomainError("الموديل ده لسه مالوش قطع طقم — كلّم المخزن");
        variant = await tx.variant.create({ data: { modelId: model.id, finishId: finish.id, sku: `${model.code}-${code}` } });
        for (const [i, p] of ref.pieces.entries()) {
          await tx.pieceSku.create({
            data: { variantId: variant.id, pieceTypeId: p.pieceTypeId, qtyPerSet: p.qtyPerSet, sku: `${variant.sku}-P${String(i + 1).padStart(2, "0")}` },
          });
        }
        await audit(tx, actor, "variant.color", "variant", variant.id, null, { ...variant, color, copiedFrom: ref.id });
      } else if (!variant.isActive) throw new DomainError(`الموديل ده باللون ${color} موقوف — كلّم المخزن`);
      const pieces = await tx.pieceSku.findMany({ where: { variantId: variant.id, isActive: true }, include: { pieceType: true }, orderBy: { sku: "asc" } });
      out.push({
        color,
        id: variant.id,
        modelId: model.id,
        finishName: finish.nameAr,
        sku: variant.sku,
        pieces: pieces.map((p) => ({ id: p.id, name: p.pieceType.nameAr, qtyPerSet: p.qtyPerSet })),
      });
    }
    await emit(tx, { type: "catalog", ids: out.map((v) => v.id) });
    return out;
  });
}
