import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { getSettings } from "@/domain/core/settings";
import { scopeContracts } from "@/lib/permissions";
import { ForbiddenError } from "@/domain/core/errors";

const DAY = 86_400_000;

/**
 * Approved reservations older than RESERVATION_AGING_DAYS whose units are not all delivered
 * (R-aging). Used by the CEO dashboard, the branch inbox and the contracts drill-down.
 */
export async function agingReservations(actor: Actor) {
  const s = await getSettings(prisma);
  const cutoff = new Date(Date.now() - s.reservationAgingDays * DAY);
  return prisma.reservation.findMany({
    where: {
      status: "APPROVED",
      decidedAt: { lt: cutoff },
      contract: { AND: [{ status: "OPEN" }, scopeContracts(actor)] },
      allocations: { some: { isActive: true } },
    },
    select: { id: true, contractId: true, branchId: true, decidedAt: true },
  });
}

/** CEO dashboard numbers (Section 7). Every number has a drill-down link in the page. */
export async function ceoDashboard(actor: Actor) {
  if (actor.role !== "CEO" && actor.role !== "ADMIN") throw new ForbiddenError("لوحة المتابعة للمدير العام بس");
  const now = Date.now();
  const since90 = new Date(now - 90 * DAY);
  const [locations, unitGroups, contractGroups, pendingHolds, openProd, readyDurations, aging, counts, aged, users, models] = await Promise.all([
    prisma.location.findMany({ where: { isActive: true }, orderBy: [{ type: "asc" }, { sort: "asc" }] }),
    prisma.stockUnit.groupBy({ by: ["locationId", "status"], where: { status: { notIn: ["DELIVERED", "VOID"] } }, _count: { _all: true } }),
    prisma.contract.groupBy({ by: ["branchId", "salesUserId"], where: { status: "OPEN" }, _count: { _all: true } }),
    prisma.reservation.groupBy({ by: ["branchId"], where: { status: "PENDING" }, _count: { _all: true } }),
    prisma.productionRequest.findMany({
      where: { status: { in: ["NEW", "IN_PROGRESS", "READY"] } },
      select: { branchId: true, status: true, variant: { select: { modelId: true } } },
    }),
    prisma.productionRequest.findMany({
      where: { readyAt: { not: null, gte: since90 } },
      select: { createdAt: true, readyAt: true },
    }),
    agingReservations(actor),
    prisma.countSession.findMany({
      where: { status: "APPROVED", approvedAt: { gte: since90 } },
      select: { id: true, _count: { select: { entries: { where: { voided: false } } } }, variances: { select: { kind: true } } },
    }),
    prisma.stockUnit.groupBy({
      by: ["locationId"],
      where: { status: { in: ["IN_STOCK", "ON_DISPLAY"] }, commitment: "FREE", createdAt: { lt: new Date(now - 90 * DAY) } },
      _count: { _all: true },
    }),
    prisma.user.findMany({ where: { role: { in: ["SALES", "BRANCH_MANAGER"] } }, select: { id: true, nameAr: true } }),
    prisma.productModel.findMany({ select: { id: true, nameAr: true } }),
  ]);

  const locName = (id: string) => locations.find((l) => l.id === id)?.nameAr ?? "";
  const STAT = ["IN_STOCK", "ON_DISPLAY", "IN_TRANSIT", "DAMAGED", "LOST"] as const;
  const unitsByLocation = locations
    .filter((l) => l.type !== "FACTORY")
    .map((l) => {
      const row: Record<string, number> = {};
      for (const s of STAT) row[s] = unitGroups.find((g) => g.locationId === l.id && g.status === s)?._count._all ?? 0;
      return { id: l.id, name: l.nameAr, counts: row, total: STAT.reduce((a, s) => a + row[s]!, 0) };
    })
    .filter((r) => r.total > 0);

  const branches = locations.filter((l) => l.type === "BRANCH");
  const contractsByBranch = branches.map((b) => {
    const rows = contractGroups.filter((g) => g.branchId === b.id);
    return {
      id: b.id,
      name: b.nameAr,
      total: rows.reduce((a, r) => a + r._count._all, 0),
      holds: pendingHolds.find((h) => h.branchId === b.id)?._count._all ?? 0,
      sales: rows
        .map((r) => ({ id: r.salesUserId, name: users.find((u) => u.id === r.salesUserId)?.nameAr ?? "", count: r._count._all }))
        .sort((a, b2) => b2.count - a.count),
    };
  });

  const prodByBranch = branches
    .map((b) => ({ id: b.id, name: b.nameAr, count: openProd.filter((p) => p.branchId === b.id).length }))
    .filter((r) => r.count);
  const modelCounts = new Map<string, number>();
  for (const p of openProd) modelCounts.set(p.variant.modelId, (modelCounts.get(p.variant.modelId) ?? 0) + 1);
  const prodByModel = [...modelCounts.entries()]
    .map(([id, count]) => ({ id, name: models.find((m) => m.id === id)?.nameAr ?? "", count }))
    .sort((a, b) => b.count - a.count);

  const avgReadyDays = readyDurations.length
    ? readyDurations.reduce((a, r) => a + (r.readyAt!.getTime() - r.createdAt.getTime()), 0) / readyDurations.length / DAY
    : null;

  // Count accuracy: share of expected units that were found where the system said they were.
  let expected = 0;
  let wrong = 0;
  for (const c of counts) {
    const missing = c.variances.filter((v) => v.kind === "MISSING").length;
    const extra = c.variances.filter((v) => v.kind !== "MISSING").length;
    const exp = c._count.entries - extra + missing;
    expected += exp;
    wrong += missing + c.variances.filter((v) => v.kind === "WRONG_LOCATION" || v.kind === "UNEXPECTED").length;
  }
  const countAccuracy = expected > 0 ? Math.max(0, (expected - wrong) / expected) : null;

  return {
    unitsByLocation,
    contractsByBranch,
    holdsTotal: pendingHolds.reduce((a, h) => a + h._count._all, 0),
    prodByBranch,
    prodByModel,
    prodOpen: openProd.length,
    prodReady: openProd.filter((p) => p.status === "READY").length,
    avgReadyDays,
    agingCount: aging.length,
    agingByBranch: branches.map((b) => ({ id: b.id, name: b.nameAr, count: aging.filter((a) => a.branchId === b.id).length })).filter((r) => r.count),
    countAccuracy,
    countSessions: counts.length,
    agedStock: aged.map((a) => ({ id: a.locationId, name: locName(a.locationId), count: a._count._all })).sort((a, b) => b.count - a.count),
    agedTotal: aged.reduce((a, r) => a + r._count._all, 0),
  };
}
