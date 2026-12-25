import { prisma } from "@/lib/db";
import { allowsCustomColor } from "@/domain/catalog/colors";
import { divisionCodeForCategory } from "@/domain/factory/divisions";
import { adjustableSetCategories, adjustableSetDivisions } from "@/config/company";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";

export interface CatalogTree {
  /** divisionName: the factory division that makes the category (follow-up 03). */
  /**
   * customColor: the forms offer "لون خاص" (parts + codes per piece). adjustableSet: the salesperson
   * may change piece counts in a full set (انتريهات/ركنات). uph: the colour starts as تنجيد, else دهان.
   */
  categories: { id: string; name: string; divisionName: string | null; customColor: boolean; adjustableSet: boolean; uph: boolean }[];
  models: { id: string; code: string; name: string; categoryId: string; imageUrl: string | null }[];
  variants: { id: string; modelId: string; finishName: string; sku: string; pieces: { id: string; name: string; qtyPerSet: number }[] }[];
}

/**
 * Active catalog for dropdowns (category → model → finish → pieces). `standardOnly`: the contract
 * forms (DECISIONS 119) list no custom-colour variants; anything special is a «تصنيع» line.
 */
export async function catalogTree(opts: { standardOnly?: boolean } = {}): Promise<CatalogTree> {
  const [categories, models, variants] = await Promise.all([
    prisma.category.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, include: { division: true } }),
    prisma.productModel.findMany({ where: { isActive: true }, orderBy: { nameAr: "asc" } }),
    prisma.variant.findMany({
      where: { isActive: true, model: { isActive: true } },
      include: { finish: true, pieces: { where: { isActive: true }, include: { pieceType: true }, orderBy: { sku: "asc" } } },
    }),
  ]);
  return {
    categories: categories.map((c) => {
      const division = c.division?.code ?? divisionCodeForCategory(c.nameAr);
      return {
        id: c.id,
        name: c.nameAr,
        divisionName: c.division?.nameAr ?? null,
        customColor: !opts.standardOnly && allowsCustomColor(c),
        adjustableSet: (adjustableSetDivisions as readonly string[]).includes(division) || (adjustableSetCategories as readonly string[]).includes(c.nameAr),
        uph: division === "UPH",
      };
    }),
    models: models.map((m) => ({ id: m.id, code: m.code, name: m.nameAr, categoryId: m.categoryId, imageUrl: m.imageUrl })),
    variants: variants
      .filter((v) => v.pieces.length && !(opts.standardOnly && isCustomFinishCode(v.finish.code)))
      .map((v) => ({
        id: v.id,
        modelId: v.modelId,
        finishName: v.finish.nameAr,
        sku: v.sku,
        pieces: v.pieces.map((p) => ({ id: p.id, name: p.pieceType.nameAr, qtyPerSet: p.qtyPerSet })),
      })),
  };
}
