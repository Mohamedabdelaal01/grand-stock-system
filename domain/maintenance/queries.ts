import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { MaintenanceStatus } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { NotFoundError } from "@/domain/core/errors";
import { actsAs, assertCan, can, canSeeCustomerPhone, roleFor, scopeMaintenance } from "@/lib/permissions";
import { photosOf } from "@/domain/production/attachments";

const include = {
  contract: { select: { id: true, contractNumber: true, customerName: true, customerPhone: true, salesUserId: true, branchId: true } },
  branch: { select: { nameAr: true } },
  items: { include: { requirement: { include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } } } } },
} satisfies Prisma.MaintenanceRequestInclude;

export const MAINTENANCE_VIEWS = ["open", "scheduled", "done", "all"] as const;
export type MaintenanceView = (typeof MAINTENANCE_VIEWS)[number];
const VIEW_STATUS: Record<MaintenanceView, MaintenanceStatus[] | null> = {
  open: ["OPEN"],
  scheduled: ["SCHEDULED"],
  done: ["DONE", "CANCELLED"],
  all: null,
};

function shape(actor: Actor, m: Prisma.MaintenanceRequestGetPayload<{ include: typeof include }>, users: Map<string, string>) {
  return {
    ...m,
    contract: { ...m.contract, customerPhone: canSeeCustomerPhone(actor) ? m.contract.customerPhone : null },
    pieces: m.items.map((i) => ({
      requirementId: i.requirementId,
      qty: i.qty,
      label: `${i.requirement.pieceSku.pieceType.nameAr} — ${i.requirement.pieceSku.variant.model.nameAr} ${i.requirement.pieceSku.variant.finish.nameAr}`,
    })),
    createdByName: users.get(m.createdBy) ?? "",
    doneByName: m.doneBy ? (users.get(m.doneBy) ?? "") : "",
    cancelledByName: m.cancelledBy ? (users.get(m.cancelledBy) ?? "") : "",
  };
}

async function names(ids: (string | null)[]) {
  const rows = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((x): x is string => !!x))] } }, select: { id: true, nameAr: true } });
  return new Map(rows.map((u) => [u.id, u.nameAr]));
}

/** The maintenance list in the actor's scope, with a count per tab. */
export async function listMaintenance(actor: Actor, view: MaintenanceView = "open", opts: { contractId?: string } = {}) {
  assertCan(actor, "maintenance.view");
  const scope = scopeMaintenance(actor);
  const base: Prisma.MaintenanceRequestWhereInput = { AND: [scope, opts.contractId ? { contractId: opts.contractId } : {}] };
  const statuses = VIEW_STATUS[view];
  const rows = await prisma.maintenanceRequest.findMany({
    where: { AND: [base, statuses ? { status: { in: statuses } } : {}] },
    include,
    // Open first by age; scheduled by visit day; closed newest first.
    orderBy: view === "scheduled" ? [{ visitDate: "asc" }] : view === "open" ? [{ createdAt: "asc" }] : [{ updatedAt: "desc" }],
    take: 300,
  });
  const groups = await prisma.maintenanceRequest.groupBy({ by: ["status"], where: base, _count: { _all: true } });
  const n = (s: MaintenanceStatus[]) => groups.filter((g) => s.includes(g.status)).reduce((a, g) => a + g._count._all, 0);
  const counts: Record<MaintenanceView, number> = { open: n(["OPEN"]), scheduled: n(["SCHEDULED"]), done: n(["DONE", "CANCELLED"]), all: n(["OPEN", "SCHEDULED", "DONE", "CANCELLED"]) };
  const users = await names(rows.flatMap((m) => [m.createdBy, m.doneBy, m.cancelledBy]));
  return { rows: rows.map((m) => shape(actor, m, users)), counts };
}

export async function getMaintenance(actor: Actor, id: string) {
  assertCan(actor, "maintenance.view");
  const m = await prisma.maintenanceRequest.findFirst({ where: { AND: [{ id }, scopeMaintenance(actor)] }, include });
  if (!m) throw new NotFoundError("طلب الصيانة مش موجود أو مش من صلاحيتك");
  const users = await names([m.createdBy, m.doneBy, m.cancelledBy, m.scheduledBy]);
  const photos = (await photosOf(prisma, "maintenance_request", [m.id])).get(m.id) ?? [];
  const manage = can(actor, "maintenance.manage") && (actsAs(actor, "maintenance.manage", "WAREHOUSE_MANAGER") || actor.locationId === m.branchId);
  return { ...shape(actor, m, users), photos, scheduledByName: m.scheduledBy ? (users.get(m.scheduledBy) ?? "") : "", canManage: manage };
}

/** Delivered pieces of a contract a maintenance request can be about (the new-request form). */
export async function maintenancePieces(actor: Actor, contractId: string) {
  assertCan(actor, "maintenance.record");
  const c = await prisma.contract.findUnique({
    where: { id: contractId },
    include: { requirements: { where: { qtyDelivered: { gt: 0 } }, include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } } } },
  });
  if (!c) throw new NotFoundError("العقد مش موجود");
  const as = roleFor(actor, "maintenance.record");
  const ok = as === "WAREHOUSE_MANAGER" || (as === "BRANCH_MANAGER" && actor.locationId === c.branchId) || (as === "SALES" && c.salesUserId === actor.id);
  if (!ok) throw new NotFoundError("العقد مش موجود أو مش من صلاحيتك");
  return {
    contract: { id: c.id, contractNumber: c.contractNumber, customerName: c.customerName, status: c.status },
    pieces: c.requirements.map((r) => ({
      requirementId: r.id,
      delivered: r.qtyDelivered,
      label: `${r.pieceSku.pieceType.nameAr} — ${r.pieceSku.variant.model.nameAr} ${r.pieceSku.variant.finish.nameAr}`,
    })),
  };
}

/** Whether the actor may open a maintenance request on this contract (contract page button). */
export function canRecordMaintenanceOn(actor: Actor, c: { branchId: string; salesUserId: string; status: string }, deliveredPieces: number) {
  if (c.status === "CANCELLED" || deliveredPieces < 1) return false;
  const as = roleFor(actor, "maintenance.record");
  return as === "WAREHOUSE_MANAGER" || (as === "BRANCH_MANAGER" && actor.locationId === c.branchId) || (as === "SALES" && c.salesUserId === actor.id);
}
