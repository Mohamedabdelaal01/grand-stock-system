import { prisma } from "@/lib/db";
import { getSettings } from "@/domain/core/settings";
import { pendingReturns } from "./returns";
import { pendingSignups } from "@/domain/admin/signup";
import { pendingFarContracts } from "@/domain/contracts/far";

/** BRANCH_MANAGER inbox ("المطلوب مني"), ordered by urgency. */
export async function inboxItems(userId: string, branchId: string) {
  const settings = await getSettings(prisma);
  const [holds, shortRows, offers, transfers, aging, returns, signups, far] = await Promise.all([
    prisma.reservation.findMany({
      // Owner 2026-12-17: a borrowed display set (DISPLAY_BORROW) waits for the CEO, not here.
      where: { status: "PENDING", branchId, approverLocationId: null },
      orderBy: { holdExpiresAt: "asc" },
      include: {
        contract: true,
        branch: { select: { nameAr: true } },
        allocations: {
          where: { isActive: true },
          include: { unit: { include: { location: true, pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } } } },
        },
      },
    }),
    prisma.$queryRaw<{ contract_id: string; contract_number: string; customer_name: string; variant_id: string; model: string; finish: string; short: number; created_at: Date }[]>`
      SELECT c.id AS contract_id, c.contract_number, c.customer_name, ps.variant_id,
             m.name_ar AS model, f.name_ar AS finish, sum(v.qty_short)::int AS short, min(c.created_at) AS created_at
      FROM v_requirement_status v
      JOIN contracts c ON c.id = v.contract_id
      JOIN piece_skus ps ON ps.id = v.piece_sku_id
      JOIN variants va ON va.id = ps.variant_id
      JOIN product_models m ON m.id = va.model_id
      JOIN finishes f ON f.id = va.finish_id
      WHERE c.branch_id = ${branchId}::uuid AND c.status = 'OPEN' AND v.qty_short > 0
        AND NOT (c.reserve_from IS NOT NULL AND c.far_approved_at IS NULL AND c.far_rejected_at IS NULL AND c.far_reserved_at IS NULL)
      GROUP BY c.id, c.contract_number, c.customer_name, ps.variant_id, m.name_ar, f.name_ar
      ORDER BY min(c.created_at)`,
    prisma.scheduledOffer.findMany({ where: { managerId: userId, status: "OPEN" }, orderBy: { createdAt: "asc" } }),
    prisma.transfer.findMany({
      where: { toLocationId: branchId, status: "DISPATCHED" },
      include: { fromLocation: true, items: { where: { removed: false } } },
      orderBy: { dispatchedAt: "asc" },
    }),
    prisma.reservation.findMany({
      where: {
        branchId,
        status: "APPROVED",
        createdAt: { lte: new Date(Date.now() - settings.reservationAgingDays * 86400_000) },
        contract: { status: "OPEN" },
        allocations: { some: { isActive: true } },
      },
      include: { contract: true, allocations: { where: { isActive: true } } },
      orderBy: { createdAt: "asc" },
    }),
    pendingReturns(branchId),
    pendingSignups({ role: "BRANCH_MANAGER", locationId: branchId }),
    pendingFarContracts(branchId),
  ]);
  const salesIds = [...new Set(holds.map((h) => h.requestedBy))];
  const sales = await prisma.user.findMany({ where: { id: { in: salesIds } } });

  // Hydrate offers (unit + request line + contract) and drop the ones that are no longer valid.
  const offerUnits = await prisma.stockUnit.findMany({
    where: { id: { in: offers.map((o) => o.unitId) } },
    include: { location: true, pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
  });
  const offerLines = await prisma.productionRequestLine.findMany({
    where: { id: { in: offers.map((o) => o.requestLineId) } },
    include: { request: { include: { contract: true } } },
  });
  const liveOffers = offers
    .map((o) => ({ offer: o, unit: offerUnits.find((u) => u.id === o.unitId)!, line: offerLines.find((l) => l.id === o.requestLineId)! }))
    .filter((x) => x.unit && x.line && x.unit.commitment === "FREE" && x.unit.status === "IN_STOCK" && (x.unit.location.type !== "BRANCH" || x.unit.locationId === branchId) && x.line.request.status === "NEW");

  return {
    holds: holds.map((h) => ({ ...h, salesName: sales.find((s) => s.id === h.requestedBy)?.nameAr ?? "" })),
    shortages: shortRows,
    offers: liveOffers,
    transfers,
    aging,
    returns,
    signups,
    far,
    agingDays: settings.reservationAgingDays,
  };
}

export async function inboxCount(userId: string, branchId: string): Promise<number> {
  const i = await inboxItems(userId, branchId);
  return i.holds.length + i.returns.length + i.shortages.length + i.offers.length + i.transfers.length + i.aging.length + i.signups.length + i.far.length;
}
