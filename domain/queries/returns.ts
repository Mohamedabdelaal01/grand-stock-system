import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { ReturnReason, ReturnStatus } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { actsAs, assertCan, can, canSeeCustomerPhone, unionScope } from "@/lib/permissions";
import { photosOf } from "@/domain/production/attachments";
import { RETURN_CONDITION_AR, RETURN_DECISION_AR, RETURN_REASON_AR, RETURN_STATUS_AR } from "@/domain/returns/labels";
import { monthStart } from "./quality";

const NONE = "00000000-0000-0000-0000-000000000000";

/** C7: which returns the actor may see. The factory sees manufacturing defects only. */
export function scopeReturns(actor: Actor): Prisma.CustomerReturnWhereInput {
  return unionScope<Prisma.CustomerReturnWhereInput>(actor, (role) => {
    switch (role) {
      case "SALES":
        return { contract: { salesUserId: actor.id } };
      case "BRANCH_MANAGER":
        return actor.locationId ? { branchId: actor.locationId } : null;
      case "FACTORY_MANAGER":
        return { items: { some: factoryItemScope(actor) } };
      case "WAREHOUSE_MANAGER":
      case "CEO":
      case "ADMIN":
        return {};
      default:
        return null;
    }
  });
}

/** The return items a factory manager may see: manufacturing defects of his division (follow-up 03). */
export function factoryItemScope(actor: Actor): Prisma.CustomerReturnItemWhereInput {
  return {
    reason: "MANUFACTURING_DEFECT",
    ...(actor.factoryDivisionId ? { unit: { pieceSku: { variant: { model: { category: { divisionId: actor.factoryDivisionId } } } } } } : {}),
  };
}

const include = {
  contract: true,
  branch: true,
  receivedLocation: true,
  recorder: true,
  items: {
    include: { unit: { include: { pieceSku: { include: { pieceType: true, variant: { include: { model: { include: { category: true } }, finish: true } } } } } } },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.CustomerReturnInclude;

type Row = Prisma.CustomerReturnGetPayload<{ include: typeof include }>;

async function shape(actor: Actor, rows: Row[]) {
  const isFactory = actor.role === "FACTORY_MANAGER";
  const itemIds = rows.flatMap((r) => r.items.map((i) => i.id));
  const [photos, deciders] = await Promise.all([
    photosOf(prisma, "customer_return_item", itemIds),
    prisma.user.findMany({ where: { id: { in: rows.map((r) => r.decidedBy).filter((x): x is string => !!x) } }, select: { id: true, nameAr: true } }),
  ]);
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    status: r.status,
    statusAr: RETURN_STATUS_AR[r.status],
    decision: r.decision,
    decisionAr: r.decision ? RETURN_DECISION_AR[r.decision] : null,
    decisionNote: r.decisionNote,
    decidedAt: r.decidedAt,
    decidedByName: deciders.find((u) => u.id === r.decidedBy)?.nameAr ?? null,
    createdAt: r.createdAt,
    branchId: r.branchId,
    branchName: r.branch.nameAr,
    receivedAt: r.receivedLocation.nameAr,
    recordedByName: r.recorder.nameAr,
    // Customer data never reaches the factory (C7).
    contract: isFactory
      ? null
      : {
          id: r.contract.id,
          contractNumber: r.contract.contractNumber,
          customerName: r.contract.customerName,
          customerPhone: canSeeCustomerPhone(actor) ? r.contract.customerPhone : null,
          status: r.contract.status,
        },
    items: r.items
      .filter(
        (i) =>
          !isFactory ||
          (i.reason === "MANUFACTURING_DEFECT" && (!actor.factoryDivisionId || i.unit.pieceSku.variant.model.category.divisionId === actor.factoryDivisionId)),
      )
      .map((i) => ({
        id: i.id,
        unitId: i.unitId,
        serial: i.unit.serial,
        piece: i.unit.pieceSku.pieceType.nameAr,
        model: i.unit.pieceSku.variant.model.nameAr,
        modelId: i.unit.pieceSku.variant.modelId,
        finish: i.unit.pieceSku.variant.finish.nameAr,
        condition: i.condition,
        conditionAr: RETURN_CONDITION_AR[i.condition],
        reason: i.reason,
        reasonAr: RETURN_REASON_AR[i.reason],
        note: i.note,
        photoIds: photos.get(i.id) ?? [],
      })),
  }));
}
export type ReturnView = Awaited<ReturnType<typeof shape>>[number];

export async function listReturns(
  actor: Actor,
  opts: { status?: ReturnStatus; reason?: ReturnReason; modelId?: string; month?: boolean; contractId?: string; branchId?: string; take?: number } = {},
) {
  assertCan(actor, "return.view");
  const itemFilter: Prisma.CustomerReturnItemWhereInput = {
    ...(opts.reason ? { reason: opts.reason } : {}),
    ...(opts.modelId ? { unit: { pieceSku: { variant: { modelId: opts.modelId } } } } : {}),
  };
  const rows = await prisma.customerReturn.findMany({
    where: {
      AND: [
        scopeReturns(actor),
        opts.status ? { status: opts.status } : {},
        opts.contractId ? { contractId: opts.contractId } : {},
        opts.branchId ? { branchId: opts.branchId } : {},
        opts.month ? { createdAt: { gte: monthStart() } } : {},
        Object.keys(itemFilter).length ? { items: { some: itemFilter } } : {},
      ],
    },
    include,
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 200,
  });
  return shape(actor, rows);
}

export async function getReturn(actor: Actor, id: string) {
  assertCan(actor, "return.view");
  const row = await prisma.customerReturn.findFirst({ where: { AND: [{ id }, scopeReturns(actor)] }, include });
  if (!row) throw new NotFoundError("المرتجع مش موجود أو مش من صلاحيتك");
  return (await shape(actor, [row]))[0]!;
}

/** C4: returns waiting for this branch manager's decision ("مرتجعات محتاجة قرار"). */
export async function pendingReturns(branchId: string) {
  return prisma.customerReturn.findMany({
    where: { branchId, status: "PENDING_DECISION" },
    include: { contract: true, items: { include: { unit: { include: { pieceSku: { include: { pieceType: true } } } } } } },
    orderBy: { createdAt: "asc" },
  });
}

/** C6: CEO card "المرتجعات" — this month by reason and model, share of delivered pieces, pending decisions. */
export async function returnsSummary(actor: Actor, now = new Date()) {
  assertCan(actor, "dashboard.view");
  const from = monthStart(now);
  const [items, delivered, pending] = await Promise.all([
    prisma.customerReturnItem.findMany({
      where: { createdAt: { gte: from } },
      include: { unit: { include: { pieceSku: { include: { variant: { include: { model: true } } } } } } },
    }),
    prisma.stockMovement.count({ where: { type: "DELIVER", createdAt: { gte: from } } }),
    prisma.customerReturn.count({ where: { status: "PENDING_DECISION" } }),
  ]);
  const byReason = new Map<ReturnReason, number>();
  const byModel = new Map<string, { modelId: string; model: string; qty: number }>();
  for (const i of items) {
    byReason.set(i.reason, (byReason.get(i.reason) ?? 0) + 1);
    const m = i.unit.pieceSku.variant.model;
    const cur = byModel.get(m.id) ?? { modelId: m.id, model: m.nameAr, qty: 0 };
    cur.qty++;
    byModel.set(m.id, cur);
  }
  return {
    from,
    total: items.length,
    delivered,
    share: delivered ? items.length / delivered : null,
    pending,
    byReason: [...byReason.entries()].map(([reason, qty]) => ({ reason, reasonAr: RETURN_REASON_AR[reason], qty })).sort((a, b) => b.qty - a.qty),
    byModel: [...byModel.values()].sort((a, b) => b.qty - a.qty),
  };
}

/** Whether a contract page should offer "مرتجع" to this actor: it has delivered units and the actor may record. */
export async function canRecordReturnOn(actor: Actor, contract: { id: string; branchId: string }) {
  if (!can(actor, "return.record")) return false;
  if (actsAs(actor, "return.record", "BRANCH_MANAGER") && actor.locationId !== contract.branchId) return false;
  const n = await prisma.stockMovement.count({ where: { type: "DELIVER", refType: "contract", refId: contract.id } });
  return n > 0;
}

/** Contracts with delivered units, for the return picker (scoped like contracts). */
export async function returnableContracts(actor: Actor, q?: string) {
  if (!can(actor, "return.record")) throw new ForbiddenError();
  const contracts = await prisma.contract.findMany({
    where: {
      status: { in: ["OPEN", "DELIVERED"] },
      requirements: { some: { qtyDelivered: { gt: 0 } } },
      ...(actsAs(actor, "return.record", "BRANCH_MANAGER") ? { branchId: actor.locationId ?? NONE } : {}),
      ...(q ? { OR: [{ contractNumber: { contains: q } }, { customerName: { contains: q, mode: "insensitive" } }] } : {}),
    },
    include: { branch: true },
    orderBy: { updatedAt: "desc" },
    take: 30,
  });
  return contracts.map((c) => ({ id: c.id, contractNumber: c.contractNumber, customerName: c.customerName, branch: c.branch.nameAr, status: c.status }));
}

/**
 * DECISIONS 105 (no labels): the pieces of a contract the customer has now, so a return picks
 * them from a list instead of scanning. Same rule as the scan check: delivered, and last delivered
 * on this contract.
 */
export async function returnableUnits(contractId: string) {
  const moves = await prisma.stockMovement.findMany({
    where: { type: "DELIVER", refType: "contract", refId: contractId, unit: { status: "DELIVERED" } },
    select: { unitId: true },
    distinct: ["unitId"],
  });
  if (!moves.length) return [];
  const ids = moves.map((m) => m.unitId);
  const last = await prisma.stockMovement.findMany({
    where: { unitId: { in: ids }, type: "DELIVER" },
    orderBy: { id: "desc" },
    select: { unitId: true, refId: true },
  });
  const lastRef = new Map<string, string | null>();
  for (const m of last) if (!lastRef.has(m.unitId)) lastRef.set(m.unitId, m.refId);
  const units = await prisma.stockUnit.findMany({
    where: { id: { in: ids.filter((id) => lastRef.get(id) === contractId) } },
    include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
    orderBy: [{ pieceSku: { pieceType: { nameAr: "asc" } } }, { serial: "asc" }],
  });
  return units.map((u) => ({
    unitId: u.id,
    serial: u.serial,
    piece: `${u.pieceSku.pieceType.nameAr} ${u.pieceSku.variant.model.nameAr} ${u.pieceSku.variant.finish.nameAr}`,
  }));
}
