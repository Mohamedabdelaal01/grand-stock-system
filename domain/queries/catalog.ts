import { prisma } from "@/lib/db";

export interface CatalogTree {
  /** divisionName: the factory division that makes the category (follow-up 03). */
  categories: { id: string; name: string; divisionName: string | null }[];
  models: { id: string; code: string; name: string; categoryId: string }[];
  variants: { id: string; modelId: string; finishName: string; sku: string; pieces: { id: string; name: string; qtyPerSet: number }[] }[];
}

/** Active catalog for dropdowns (category → model → finish → pieces). */
export async function catalogTree(): Promise<CatalogTree> {
  const [categories, models, variants] = await Promise.all([
    prisma.category.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, include: { division: true } }),
    prisma.productModel.findMany({ where: { isActive: true }, orderBy: { nameAr: "asc" } }),
    prisma.variant.findMany({
      where: { isActive: true, model: { isActive: true } },
      include: { finish: true, pieces: { where: { isActive: true }, include: { pieceType: true }, orderBy: { sku: "asc" } } },
    }),
  ]);
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.nameAr, divisionName: c.division?.nameAr ?? null })),
    models: models.map((m) => ({ id: m.id, code: m.code, name: m.nameAr, categoryId: m.categoryId })),
    variants: variants
      .filter((v) => v.pieces.length)
      .map((v) => ({
        id: v.id,
        modelId: v.modelId,
        finishName: v.finish.nameAr,
        sku: v.sku,
        pieces: v.pieces.map((p) => ({ id: p.id, name: p.pieceType.nameAr, qtyPerSet: p.qtyPerSet })),
      })),
  };
}
