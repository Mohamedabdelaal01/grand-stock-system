import { prisma } from "@/lib/db";
import { completeSets } from "@/domain/contracts/requirements";

export interface StockPiece {
  pieceSkuId: string;
  pieceName: string;
  qtyPerSet: number;
  byLocation: Record<string, { free: number; held: number; reserved: number; inTransit: number; onDisplayFree: number; damaged: number }>;
}

/** A piece someone photographed (display pieces in another colour), so every branch can see it. */
export interface StockPhoto {
  unitId: string;
  serial: string;
  pieceName: string;
  onDisplay: boolean;
  photoIds: string[];
}

export interface StockCard {
  variantId: string;
  modelImage: string | null;
  /** locationId → photographed pieces there (in stock or on display). */
  photosByLocation: Record<string, StockPhoto[]>;
  sku: string;
  modelCode: string;
  modelName: string;
  finishName: string;
  categoryName: string;
  pieces: StockPiece[];
  setsByLocation: Record<string, number>;
  /** Extra complete sets per location once free display pieces count too (a showroom's display set). */
  displaySetsByLocation: Record<string, number>;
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
        SELECT * FROM v_piece_availability WHERE piece_sku_id = ANY(${skuIds}::uuid[])
          AND free + held + reserved + in_transit + on_display_free + damaged > 0`
    : [];
  const photoRows = skuIds.length
    ? await prisma.$queryRaw<{ unit_id: string; serial: string; piece_sku_id: string; location_id: string; status: string; attachment_id: string }[]>`
        SELECT u.id AS unit_id, u.serial, u.piece_sku_id, u.location_id, u.status::text AS status, ea.attachment_id
        FROM entity_attachments ea JOIN stock_units u ON u.id = ea.entity_id
        WHERE ea.entity_type = 'stock_unit' AND u.piece_sku_id = ANY(${skuIds}::uuid[]) AND u.status IN ('IN_STOCK', 'ON_DISPLAY')
        ORDER BY u.serial, ea.created_at`
    : [];
  const cards: StockCard[] = variants.map((v) => {
    const photosByLocation: StockCard["photosByLocation"] = {};
    for (const p of v.pieces) {
      for (const r of photoRows.filter((x) => x.piece_sku_id === p.id)) {
        const list = (photosByLocation[r.location_id] ??= []);
        const item = list.find((x) => x.unitId === r.unit_id);
        if (item) item.photoIds.push(r.attachment_id);
        else list.push({ unitId: r.unit_id, serial: r.serial, pieceName: p.pieceType.nameAr, onDisplay: r.status === "ON_DISPLAY", photoIds: [r.attachment_id] });
      }
    }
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
    const displaySetsByLocation: Record<string, number> = {};
    for (const l of locations) {
      setsByLocation[l.id] = completeSets(pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: p.byLocation[l.id]?.free ?? 0 })));
      const withDisplay = completeSets(
        pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: (p.byLocation[l.id]?.free ?? 0) + (p.byLocation[l.id]?.onDisplayFree ?? 0) })),
      );
      displaySetsByLocation[l.id] = withDisplay - setsByLocation[l.id]!;
    }
    const totalFree = pieces.reduce((s, p) => s + Object.values(p.byLocation).reduce((a, b) => a + b.free + b.onDisplayFree, 0), 0);
    return {
      variantId: v.id,
      modelImage: v.model.imageUrl,
      photosByLocation,
      sku: v.sku,
      modelCode: v.model.code,
      modelName: v.model.nameAr,
      finishName: v.finish.nameAr,
      categoryName: v.model.category.nameAr,
      pieces,
      setsByLocation,
      displaySetsByLocation,
      totalFree,
    };
  });
  return { cards, locations };
}
