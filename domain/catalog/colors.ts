import { createHash } from "node:crypto";
import { z } from "zod";
import { withTx, type Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { uuidSchema } from "@/domain/core/validation";
import { can } from "@/lib/permissions";
import { customColorDivisions, standardFinish } from "@/config/company";
import { divisionCodeForCategory } from "@/domain/factory/divisions";
import { COLOR_CODE_MESSAGE, COLOR_CODE_RE, COLOR_PARTS_MAX, canonicalParts, colorKey, colorName, normColorCode, type ColorPart } from "@/domain/catalog/color-spec";

/**
 * Custom colours ("لون خاص"): a colour is stored as a finish, so stock, holds, shortages and
 * production requests stay per colour with no special cases: a piece in تنجيد 512 is a different
 * SKU from the standard one. The finish code is C-<code> for the single "لون" of the first version,
 * C-<hash of the colour key> for colours made of parts, and X-OTHER for an unknown colour.
 */
export const colorCodeSchema = z
  .string()
  .transform(normColorCode)
  .pipe(z.string().regex(COLOR_CODE_RE, { message: COLOR_CODE_MESSAGE }));

const partSchema = z.object({ type: z.enum(["UPH", "VEN", "PNT", "CLR"]), code: colorCodeSchema });
/** A plain string is the old single "لون <code>" ("" = unknown); an array is the colour's parts. */
const specSchema = z.union([
  z.literal("").transform((): ColorPart[] => []),
  colorCodeSchema.transform((code): ColorPart[] => [{ type: "CLR", code }]),
  z.array(partSchema).min(1).max(COLOR_PARTS_MAX),
]);

export function colorFinishCode(parts: ColorPart[]) {
  const c = canonicalParts(parts);
  if (!c.length) return "X-OTHER";
  if (c.length === 1 && c[0]!.type === "CLR") return `C-${c[0]!.code}`;
  return `C-${createHash("sha256").update(colorKey(c)).digest("hex").slice(0, 10).toUpperCase()}`;
}
const isColourFinish = (code: string) => code.startsWith("C-") || code === "X-OTHER";

/** Whether models of this category may be sold in a custom colour (by the category's division). */
export function allowsCustomColor(category: { nameAr: string; division?: { code: string } | null }) {
  const code = category.division?.code ?? divisionCodeForCategory(category.nameAr);
  return (customColorDivisions as readonly string[]).includes(code);
}

const PURPOSE_ACTION = { contract: "contract.create", stock: "units.opening", production: "production.create" } as const;

const resolveSchema = z.object({
  modelId: uuidSchema,
  colors: z.array(specSchema).min(1).max(20),
  /**
   * contract: a salesperson selling in the customer's colour, per piece.
   * production: a branch manager asking the factory for display/stock pieces in a colour.
   * stock: the warehouse recording pieces that exist in another colour (code may be unknown).
   */
  purpose: z.enum(["contract", "production", "stock"]).default("contract"),
});

export interface ColorVariant {
  /** colorKey() of the requested colour, so the form can match each answer to its pieces. */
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
  return withPieces.find((v) => v.finish.code === standardFinish.code) ?? withPieces.find((v) => !isColourFinish(v.finish.code)) ?? withPieces[0] ?? null;
}

/**
 * Find or create the variant of a model in each typed colour (contract form, production request,
 * opening balance).
 * Idempotent: the same model + colour always returns the same variant. New colour variants get the
 * standard variant's set pieces. Only for models whose category allows custom colours.
 */
export async function resolveColorVariants(actor: Actor, raw: z.input<typeof resolveSchema>): Promise<ColorVariant[]> {
  const input = resolveSchema.parse(raw);
  if (!can(actor, PURPOSE_ACTION[input.purpose])) throw new ForbiddenError();
  if (input.purpose !== "stock" && input.colors.some((c) => !c.length)) throw new DomainError("اكتب كود اللون");
  const colors = [...new Map(input.colors.map((c) => [colorKey(c), canonicalParts(c)])).values()];
  return withTx(async (tx) => {
    const model = await tx.productModel.findUnique({ where: { id: input.modelId }, include: { category: { include: { division: true } } } });
    if (!model || !model.isActive) throw new NotFoundError("الموديل ده مش موجود");
    if (input.purpose !== "stock" && !allowsCustomColor(model.category)) throw new DomainError("الموديل ده بيتباع بالتشطيبات المسجلة بس");
    const out: ColorVariant[] = [];
    let ref: Awaited<ReturnType<typeof referenceVariant>> | undefined;
    for (const color of colors) {
      const code = colorFinishCode(color);
      let finish = await tx.finish.findUnique({ where: { code } });
      if (!finish) {
        finish = await tx.finish.create({ data: { code, nameAr: colorName(color) } });
        await audit(tx, actor, "finish.create", "finish", finish.id, null, finish);
      } else if (!finish.isActive) throw new DomainError(`${finish.nameAr} موقوف — كلّم المخزن`);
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
        await audit(tx, actor, "variant.color", "variant", variant.id, null, { ...variant, color: colorKey(color), copiedFrom: ref.id });
      } else if (!variant.isActive) throw new DomainError(`الموديل ده ${finish.nameAr} موقوف — كلّم المخزن`);
      const pieces = await tx.pieceSku.findMany({ where: { variantId: variant.id, isActive: true }, include: { pieceType: true }, orderBy: { sku: "asc" } });
      out.push({
        color: colorKey(color),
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
