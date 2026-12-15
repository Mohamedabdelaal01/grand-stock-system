import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiAllowed, pageParams } from "@/lib/api-auth";
import { GONE_STATUSES } from "@/domain/stock/state";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock — free/committed counts per piece SKU and location (read-only). */
export async function GET(req: Request) {
  if (!(await apiAllowed(req))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { sp } = pageParams(req);
  const location = sp.get("location") ?? undefined;
  const groups = await prisma.stockUnit.groupBy({
    by: ["pieceSkuId", "locationId", "status", "commitment"],
    where: { status: { notIn: [...GONE_STATUSES] }, ...(location ? { location: { code: location } } : {}) },
    _count: { _all: true },
  });
  const [skus, locs] = await Promise.all([
    prisma.pieceSku.findMany({ where: { id: { in: [...new Set(groups.map((g) => g.pieceSkuId))] } }, include: { pieceType: true, variant: { include: { model: true, finish: true } } } }),
    prisma.location.findMany(),
  ]);
  const data = groups.map((g) => {
    const s = skus.find((x) => x.id === g.pieceSkuId)!;
    return {
      sku: s.sku, model: s.variant.model.code, finish: s.variant.finish.code, piece: s.pieceType.nameAr,
      location: locs.find((l) => l.id === g.locationId)?.code, status: g.status, commitment: g.commitment, qty: g._count._all,
    };
  });
  return NextResponse.json({ data, generatedAt: new Date().toISOString() });
}
