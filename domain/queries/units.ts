import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { NotFoundError } from "@/domain/core/errors";
import { parseScan } from "@/domain/contracts/delivery";
import { normalizeDigits } from "@/domain/core/validation";
import { actsAs } from "@/lib/permissions";

export const unitInclude = {
  location: true,
  pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } },
} satisfies Prisma.StockUnitInclude;

export type UnitRow = Prisma.StockUnitGetPayload<{ include: typeof unitInclude }>;

export function pieceName(u: { pieceSku: { pieceType: { nameAr: string }; variant: { model: { nameAr: string }; finish: { nameAr: string } } } }) {
  return `${u.pieceSku.pieceType.nameAr} ${u.pieceSku.variant.model.nameAr} — ${u.pieceSku.variant.finish.nameAr}`;
}

/** Search by serial / scan payload / model name. Exact scan matches first. */
export async function searchUnits(q: string, opts: { locationId?: string; status?: string; agedDays?: number; take?: number } = {}) {
  const raw = normalizeDigits(q).trim();
  const where: Prisma.StockUnitWhereInput = {};
  if (opts.locationId) where.locationId = opts.locationId;
  if (opts.status) where.status = opts.status as Prisma.StockUnitWhereInput["status"];
  if (opts.agedDays) {
    where.createdAt = { lt: new Date(Date.now() - opts.agedDays * 86_400_000) };
    where.commitment = "FREE";
    if (!opts.status) where.status = { in: ["IN_STOCK", "ON_DISPLAY"] };
  }
  if (raw) {
    const p = parseScan(raw);
    where.OR = [
      ...(p.token ? [{ qrToken: p.token }] : []),
      ...(p.serial ? [{ serial: p.serial }, { serial: { contains: raw.toUpperCase() } }] : []),
      { pieceSku: { variant: { model: { nameAr: { contains: raw } } } } },
      { pieceSku: { variant: { model: { code: { contains: raw.toUpperCase() } } } } },
      { pieceSku: { sku: { contains: raw.toUpperCase() } } },
      { pieceSku: { pieceType: { nameAr: { contains: raw } } } },
    ];
  }
  return prisma.stockUnit.findMany({ where, include: unitInclude, orderBy: { serial: "asc" }, take: opts.take ?? 60 });
}

export async function findUnitByScan(scan: string) {
  const p = parseScan(scan);
  return prisma.stockUnit.findFirst({ where: p.token ? { qrToken: p.token } : { serial: p.serial }, select: { id: true } });
}

const MOVE_AR: Record<string, string> = {
  OPENING_BALANCE: "رصيد افتتاحي",
  PRODUCTION_RECEIPT: "استلام من المصنع",
  HOLD: "اتمسكت لعقد",
  RESERVE: "اتسكّنت على عقد",
  RELEASE: "اتفكّت من العقد",
  DELIVER: "اتسلّمت للعميل",
  TRANSFER_DISPATCH: "خرجت في تحويل",
  TRANSFER_RECEIVE: "اتستلمت من تحويل",
  DISPLAY_ON: "اتحطت في العرض",
  DISPLAY_OFF: "اتشالت من العرض",
  MARK_DAMAGED: "اتسجلت تالفة",
  REPAIRED: "اتصلحت",
  COUNT_ADJUST_LOST: "اتسجلت مفقودة في الجرد",
  COUNT_ADJUST_FOUND: "اتلقت في الجرد",
  COUNT_RELOCATE: "اتصحح مكانها في الجرد",
  CUSTOMER_RETURN: "مرتجع من عميل",
  ENTRY_VOID: "اتلغت — كانت متسجلة غلط",
  BIN_CHANGE: "اتغيّر مكانها في المخزن",
};
export const movementLabel = (t: string) => MOVE_AR[t] ?? t;

/** Unit detail with its full movement timeline and current allocation. */
export async function getUnit(id: string) {
  const unit = await prisma.stockUnit.findUnique({
    where: { id },
    include: {
      ...unitInclude,
      productionRequest: { select: { id: true, code: true } },
      movements: { orderBy: { id: "desc" }, take: 200, include: { fromLocation: true, toLocation: true } },
      allocations: {
        where: { isActive: true },
        include: { reservation: { include: { contract: { select: { id: true, contractNumber: true, customerName: true, branchId: true, status: true } } } } },
      },
    },
  });
  if (!unit) throw new NotFoundError("القطعة مش موجودة");
  const userIds = [...new Set(unit.movements.map((m) => m.userId).filter((x): x is string => !!x))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nameAr: true } });
  return { ...unit, userName: (uid: string | null) => users.find((u) => u.id === uid)?.nameAr ?? "السيستم" };
}

/** Units allocated (approved) to a contract that the actor may deliver, plus the rest for context. */
export async function contractDeliveryUnits(actor: Actor, contractId: string) {
  const allocs = await prisma.allocation.findMany({
    where: { isActive: true, reservation: { contractId, status: "APPROVED" } },
    include: { unit: { include: unitInclude } },
  });
  const mine = (u: UnitRow) =>
    actsAs(actor, "delivery.deliver", "WAREHOUSE_MANAGER") ? u.location.type === "WAREHOUSE" : u.locationId === actor.locationId;
  const rows = allocs.map((a) => ({
    id: a.unit.id,
    serial: a.unit.serial,
    name: pieceName(a.unit),
    location: a.unit.location.nameAr,
    status: a.unit.status,
    commitment: a.unit.commitment,
    deliverable: mine(a.unit) && a.unit.status !== "IN_TRANSIT",
  }));
  rows.sort((x, y) => Number(y.deliverable) - Number(x.deliverable) || x.serial.localeCompare(y.serial));
  return rows;
}

/** Units waiting for a label print (label_queue). */
export async function labelQueue(take = 200) {
  const q = await prisma.labelQueue.findMany({ where: { printedAt: null }, orderBy: { id: "asc" }, take });
  const units = await prisma.stockUnit.findMany({ where: { id: { in: q.map((x) => x.unitId) } }, include: unitInclude });
  return units;
}

export async function unitsForLabels(ids: string[]) {
  if (!ids.length) return [];
  const units = await prisma.stockUnit.findMany({ where: { id: { in: ids } }, include: unitInclude });
  const order = new Map(ids.map((id, i) => [id, i]));
  return units.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}
