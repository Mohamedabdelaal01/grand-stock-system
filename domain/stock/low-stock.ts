import { prisma, withTx } from "@/lib/db";
import { company } from "@/config/company";
import { completeSets } from "@/domain/contracts/requirements";
import { factoryManagers, notifyUsers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { divisionForVariant } from "@/domain/factory/divisions";

const isColourFinish = (code: string) => code.startsWith("C-") || code === "X-OTHER";

/**
 * Owner 2026-12-15: when a model's free full sets in the main warehouse drop under
 * its stock target (its own number, else `lowStockSets`), its factory division's managers get one notification. It fires again only after
 * the count went back up to the threshold and dropped again. The first time a variant is seen it is
 * only recorded, so models that are already low on the day this starts don't all fire at once.
 * Standard finishes only (custom colours are made to order). Runs in housekeeping (every 15 min).
 */
export async function lowStockSweep(now = new Date()) {
  const s = await getSettings(prisma);
  const out = { checked: 0, alerted: 0, cleared: 0 };
  const wh = await prisma.location.findFirst({ where: { code: company.warehouses[0]!.code, isActive: true } });
  if (!wh) return out;
  const variants = await prisma.variant.findMany({
    where: { isActive: true, model: { isActive: true }, pieces: { some: { isActive: true } } },
    include: { finish: true, model: true, pieces: { where: { isActive: true }, select: { id: true, qtyPerSet: true } } },
  });
  const standard = variants.filter((v) => !isColourFinish(v.finish.code));
  const skuIds = standard.flatMap((v) => v.pieces.map((p) => p.id));
  const rows = skuIds.length
    ? await prisma.$queryRaw<{ piece_sku_id: string; free: number }[]>`
        SELECT piece_sku_id, free FROM v_piece_availability WHERE location_id = ${wh.id}::uuid AND piece_sku_id = ANY(${skuIds}::uuid[])`
    : [];
  const free = new Map(rows.map((r) => [r.piece_sku_id, Number(r.free)]));
  const shared = Number(s.lowStockSets);
  for (const v of standard) {
    out.checked++;
    const threshold = v.stockTargetSets ?? shared;
    const sets = completeSets(v.pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: free.get(p.id) ?? 0 })));
    const low = threshold > 0 && sets < threshold;
    if (!v.lowStockCheckedAt) {
      await prisma.variant.update({ where: { id: v.id }, data: { lowStockCheckedAt: now, lowStockSince: low ? now : null } });
      continue;
    }
    if (low && !v.lowStockSince) {
      await withTx(async (tx) => {
        const claimed = await tx.variant.updateMany({ where: { id: v.id, lowStockSince: null }, data: { lowStockSince: now } });
        if (!claimed.count) return;
        const division = await divisionForVariant(tx, v.id);
        const name = v.finish.code === "STD" || variants.filter((x) => x.modelId === v.modelId).length === 1 ? v.model.nameAr : `${v.model.nameAr} — ${v.finish.nameAr}`;
        await notifyUsers(tx, await factoryManagers(tx, division.id), {
          type: "stock.low",
          titleAr: sets === 0 ? `${name}: مفيش ولا طقم كامل فاضي في ${wh.nameAr}` : `${name}: فاضل ${sets} طقم بس في ${wh.nameAr}`,
          bodyAr: `الأطقم الكاملة الفاضية قلّت عن ${threshold} — شوف لو محتاج تصنّع`,
          link: `/stock?q=${encodeURIComponent(v.model.code)}`,
        });
        out.alerted++;
      });
    } else if (!low && v.lowStockSince) {
      await prisma.variant.update({ where: { id: v.id }, data: { lowStockSince: null } });
      out.cleared++;
    }
  }
  return out;
}
