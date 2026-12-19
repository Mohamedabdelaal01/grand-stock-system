import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { actsAs } from "@/lib/permissions";
import { getSettings } from "@/domain/core/settings";
import { pieceName, unitInclude } from "./units";

/**
 * DECISIONS 106: read models for the warehouse bays and the missing parts. A bay counts the pieces
 * still physically in a warehouse (in stock or damaged), held or free.
 */
const IN_WAREHOUSE = { status: { in: ["IN_STOCK", "DAMAGED"] }, location: { type: "WAREHOUSE" } } satisfies Prisma.StockUnitWhereInput;

/** Pieces per bay (the admin list's order first, then any old bay still in use), plus the ones with none. */
export async function binsOverview() {
  const [settings, groups] = await Promise.all([
    getSettings(prisma),
    prisma.stockUnit.groupBy({ by: ["bin"], where: IN_WAREHOUSE, _count: { _all: true } }),
  ]);
  const count = new Map(groups.map((g) => [g.bin, g._count._all]));
  const names = [...settings.warehouseBins, ...groups.map((g) => g.bin).filter((b): b is string => !!b && !settings.warehouseBins.includes(b))];
  return {
    bins: names.map((name) => ({ name, count: count.get(name) ?? 0, listed: settings.warehouseBins.includes(name) })),
    none: count.get(null) ?? 0,
    total: groups.reduce((s, g) => s + g._count._all, 0),
    list: settings.warehouseBins,
  };
}

/** The active contract a unit is held or reserved for (number only; no customer data). */
async function contractsOf(unitIds: string[]) {
  if (!unitIds.length) return new Map<string, { id: string; contractNumber: string; branchName: string }>();
  const allocs = await prisma.allocation.findMany({
    where: { unitId: { in: unitIds }, isActive: true },
    select: { unitId: true, reservation: { select: { contract: { select: { id: true, contractNumber: true, branch: { select: { nameAr: true } } } } } } },
  });
  return new Map(allocs.map((a) => [a.unitId, { id: a.reservation.contract.id, contractNumber: a.reservation.contract.contractNumber, branchName: a.reservation.contract.branch.nameAr }]));
}

async function openPartsOf(unitIds: string[]) {
  const parts = unitIds.length ? await prisma.unitMissingPart.findMany({ where: { unitId: { in: unitIds }, resolvedAt: null }, orderBy: { createdAt: "asc" } }) : [];
  const out = new Map<string, { id: string; note: string }[]>();
  for (const p of parts) out.set(p.unitId, [...(out.get(p.unitId) ?? []), { id: p.id, note: p.note }]);
  return out;
}

/** Pieces in one bay (`null` = in a warehouse with no bay yet), grouped by model for the page. */
export async function binUnits(bin: string | null, take = 400) {
  const units = await prisma.stockUnit.findMany({
    where: { ...IN_WAREHOUSE, bin },
    include: unitInclude,
    orderBy: [{ pieceSku: { variant: { model: { nameAr: "asc" } } } }, { pieceSku: { sku: "asc" } }, { createdAt: "asc" }],
    take,
  });
  const ids = units.map((u) => u.id);
  const [contracts, parts] = await Promise.all([contractsOf(ids), openPartsOf(ids)]);
  return units.map((u) => ({
    id: u.id,
    serial: u.serial,
    name: pieceName(u),
    piece: u.pieceSku.pieceType.nameAr,
    model: u.pieceSku.variant.model.nameAr,
    finish: u.pieceSku.variant.finish.nameAr,
    status: u.status,
    commitment: u.commitment,
    location: u.location.nameAr,
    contract: contracts.get(u.id) ?? null,
    parts: parts.get(u.id) ?? [],
  }));
}

/**
 * Open missing parts, oldest first. The warehouse and ADMIN see every place; a branch manager his
 * showroom's pieces only (R14).
 */
export async function openMissingParts(actor: Actor) {
  const own = actsAs(actor, "units.parts", "BRANCH_MANAGER");
  const parts = await prisma.unitMissingPart.findMany({
    where: { resolvedAt: null, unit: { status: { notIn: ["DELIVERED", "LOST", "VOID"] }, ...(own ? { locationId: actor.locationId ?? "" } : {}) } },
    include: { unit: { include: unitInclude } },
    orderBy: { createdAt: "asc" },
    take: 500,
  });
  const contracts = await contractsOf([...new Set(parts.map((p) => p.unitId))]);
  return parts.map((p) => ({
    id: p.id,
    note: p.note,
    createdAt: p.createdAt,
    unitId: p.unitId,
    serial: p.unit.serial,
    name: pieceName(p.unit),
    location: p.unit.location.nameAr,
    bin: p.unit.bin,
    contract: contracts.get(p.unitId) ?? null,
  }));
}

/** How many parts are still missing (warehouse home tile). */
export function openMissingPartsCount(actor: Actor) {
  const own = actsAs(actor, "units.parts", "BRANCH_MANAGER");
  return prisma.unitMissingPart.count({
    where: { resolvedAt: null, unit: { status: { notIn: ["DELIVERED", "LOST", "VOID"] }, ...(own ? { locationId: actor.locationId ?? "" } : {}) } },
  });
}

/** For a list of units (the delivery list): each one's bay and its open missing parts. */
export async function unitPlaces(unitIds: string[]) {
  const [units, parts] = await Promise.all([
    unitIds.length ? prisma.stockUnit.findMany({ where: { id: { in: unitIds } }, select: { id: true, bin: true } }) : [],
    openPartsOf(unitIds),
  ]);
  return new Map(unitIds.map((id) => [id, { bin: units.find((u) => u.id === id)?.bin ?? null, parts: parts.get(id) ?? [] }]));
}

/** Every missing part ever noted on one unit, open first (unit page). */
export async function unitParts(unitId: string) {
  const rows = await prisma.unitMissingPart.findMany({ where: { unitId }, orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }] });
  const userIds = [...new Set(rows.flatMap((r) => [r.createdBy, r.resolvedBy]).filter((x): x is string => !!x))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nameAr: true } }) : [];
  const name = (id: string | null) => users.find((u) => u.id === id)?.nameAr ?? "السيستم";
  return rows.map((r) => ({ id: r.id, note: r.note, createdAt: r.createdAt, by: name(r.createdBy), resolvedAt: r.resolvedAt, resolvedBy: r.resolvedBy ? name(r.resolvedBy) : null, resolveNote: r.resolveNote }));
}

/** Hand-overs of one contract: who handed it over and who carried it. */
export async function contractDeliveries(contractId: string) {
  const rows = await prisma.contractDelivery.findMany({ where: { contractId }, orderBy: { createdAt: "asc" } });
  const ids = [...new Set(rows.flatMap((r) => [r.userId, r.locationId]))];
  const [users, locs] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, nameAr: true } }),
    prisma.location.findMany({ where: { id: { in: ids } }, select: { id: true, nameAr: true } }),
  ]);
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt,
    units: r.unitCount,
    place: locs.find((l) => l.id === r.locationId)?.nameAr ?? "",
    by: users.find((u) => u.id === r.userId)?.nameAr ?? "",
    handedBy: r.handedBy,
    shippedBy: r.shippedBy,
  }));
}
