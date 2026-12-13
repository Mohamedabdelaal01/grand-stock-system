import { prisma } from "@/lib/db";
import { completeSets } from "@/domain/contracts/requirements";

export interface StockPiece {
  pieceSkuId: string;
  pieceName: string;
  qtyPerSet: number;
  byLocation: Record<string, { free: number; held: number; reserved: number; inTransit: number; onDisplayFree: number; damaged: number }>;
}

export interface StockCard {
  variantId: string;
  sku: string;
  modelCode: string;
  modelName: string;
  finishName: string;
  categoryName: string;
  pieces: StockPiece[];
  setsByLocation: Record<string, number>;
  totalFree: number;
}

/** Availability by model+finish, with complete sets per location (free, in stock). */
export async function stockCards(opts: { q?: string; categoryId?: string } = {}) {
  const locations = await prisma.location.findMany({ where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH"] } }, orderBy: [{ type: "desc" }, { sort: "asc" }] });
  const q = opts.q?.trim();
  const variants = await prisma.variant.findMany({
    where: {
      isActive: true,
      model: {
        isActive: true,
        ...(opts.categoryId ? { categoryId: opts.categoryId } : {}),
      },
      ...(q
        ? {
            OR: [
              { sku: { contains: q, mode: "insensitive" } },
              { model: { nameAr: { contains: q } } },
              { model: { code: { contains: q, mode: "insensitive" } } },
              { model: { category: { nameAr: { contains: q } } } },
              { finish: { nameAr: { contains: q } } },
            ],
          }
        : {}),
    },
    include: {
      model: { include: { category: true } },
      finish: true,
      pieces: { where: { isActive: true }, include: { pieceType: true }, orderBy: { sku: "asc" } },
    },
    orderBy: [{ model: { category: { sort: "asc" } } }, { model: { nameAr: "asc" } }],
    take: 300,
  });
  const skuIds = variants.flatMap((v) => v.pieces.map((p) => p.id));
  const avail = skuIds.length
    ? await prisma.$queryRaw<{ piece_sku_id: string; location_id: string; free: number; held: number; reserved: number; in_transit: number; on_display_free: number; damaged: number }[]>`
        SELECT * FROM v_piece_availability WHERE piece_sku_id = ANY(${skuIds}::uuid[])`
    : [];
  const cards: StockCard[] = variants.map((v) => {
    const pieces: StockPiece[] = v.pieces.map((p) => {
      const byLocation: StockPiece["byLocation"] = {};
      for (const a of avail.filter((x) => x.piece_sku_id === p.id)) {
        byLocation[a.location_id] = {
          free: a.free,
          held: a.held,
          reserved: a.reserved,
          inTransit: a.in_transit,
          onDisplayFree: a.on_display_free,
          damaged: a.damaged,
        };
      }
      return { pieceSkuId: p.id, pieceName: p.pieceType.nameAr, qtyPerSet: p.qtyPerSet, byLocation };
    });
    const setsByLocation: Record<string, number> = {};
    for (const l of locations) {
      setsByLocation[l.id] = completeSets(pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: p.byLocation[l.id]?.free ?? 0 })));
    }
    const totalFree = pieces.reduce((s, p) => s + Object.values(p.byLocation).reduce((a, b) => a + b.free + b.onDisplayFree, 0), 0);
    return {
      variantId: v.id,
      sku: v.sku,
      modelCode: v.model.code,
      modelName: v.model.nameAr,
      finishName: v.finish.nameAr,
      categoryName: v.model.category.nameAr,
      pieces,
      setsByLocation,
      totalFree,
    };
  });
  return { cards, locations };
}
