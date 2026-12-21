import { contractStates } from "@/domain/contracts/readiness";
import { prisma, type Prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { can, roleFor } from "@/lib/permissions";
import { unitInclude, pieceName } from "./units";

/** Transfers visible to the actor: warehouse/CEO (and approvers) see all; anyone else his own place's. */
function scopeTransfers(actor: Actor): Prisma.TransferWhereInput {
  const viewAs = roleFor(actor, "transfer.view");
  if (viewAs === "WAREHOUSE_MANAGER" || viewAs === "CEO" || can(actor, "transfer.approve")) return {};
  if (viewAs || can(actor, "transfer.manage") || can(actor, "transfer.receive")) {
    return { OR: [{ toLocationId: actor.locationId ?? "-" }, { fromLocationId: actor.locationId ?? "-" }] };
  }
  throw new ForbiddenError();
}

/** Owner 2026-12-16: transfers waiting for the CEO's yes or no. */
export async function transfersAwaitingApproval(actor: Actor) {
  if (!can(actor, "transfer.approve")) return [];
  return prisma.transfer.findMany({
    where: { status: "DRAFT", needsAcceptance: true, acceptedAt: null },
    include: { fromLocation: true, toLocation: true, _count: { select: { items: { where: { removed: false } } } } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
}

/** Owner 2026-12-17: a branch asking for another showroom's displayed set waits for the CEO. */
export async function borrowsAwaitingApproval(actor: Actor) {
  if (!can(actor, "borrow.decide")) return [];
  const rows = await prisma.reservation.findMany({
    where: { status: "PENDING", source: "DISPLAY_BORROW", holdExpiresAt: { gt: new Date() } },
    include: {
      contract: { select: { contractNumber: true, customerName: true } },
      branch: { select: { nameAr: true } },
      approverLocation: { select: { nameAr: true } },
      allocations: {
        where: { isActive: true },
        include: { unit: { include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } } } },
      },
    },
    orderBy: { holdExpiresAt: "asc" },
    take: 50,
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, nameAr: true } });
  return rows.map((r) => ({ ...r, salesName: users.find((u) => u.id === r.requestedBy)?.nameAr ?? "" }));
}

export async function listTransfers(actor: Actor, opts: { status?: string } = {}) {
  const where: Prisma.TransferWhereInput = { AND: [scopeTransfers(actor), opts.status ? { status: opts.status as Prisma.TransferWhereInput["status"] } : {}] };
  const rows = await prisma.transfer.findMany({
    where,
    include: { fromLocation: true, toLocation: true, _count: { select: { items: { where: { removed: false } } } } },
    orderBy: [{ updatedAt: "desc" }],
    take: 200,
  });
  return rows;
}

export async function getTransfer(actor: Actor, id: string) {
  const t = await prisma.transfer.findFirst({
    where: { AND: [{ id }, scopeTransfers(actor)] },
    include: {
      fromLocation: true,
      toLocation: true,
      productionRequest: { select: { id: true, code: true } },
      items: { where: { removed: false }, include: { unit: { include: unitInclude } } },
    },
  });
  if (!t) throw new NotFoundError("التحويل مش موجود أو مش من صلاحيتك");
  const users = await prisma.user.findMany({
    where: { id: { in: [t.createdBy, t.receivedBy, t.acceptedBy, t.rejectedBy].filter((x): x is string => !!x) } },
    select: { id: true, nameAr: true },
  });
  return {
    ...t,
    createdByName: users.find((u) => u.id === t.createdBy)?.nameAr ?? "",
    receivedByName: users.find((u) => u.id === t.receivedBy)?.nameAr ?? "",
    acceptedByName: users.find((u) => u.id === t.acceptedBy)?.nameAr ?? "",
    rejectedByName: users.find((u) => u.id === t.rejectedBy)?.nameAr ?? "",
    rows: t.items
      .map((i) => ({ id: i.unit.id, serial: i.unit.serial, name: pieceName(i.unit), received: i.received, missing: i.missing, status: i.unit.status, commitment: i.unit.commitment }))
      .sort((a, b) => a.serial.localeCompare(b.serial)),
  };
}

/** WAREHOUSE_MANAGER/ADMIN: every session; CEO: the ones to approve; a counter: his own. */
function countScope(actor: Actor): Prisma.CountSessionWhereInput | null {
  const roles = [roleFor(actor, "count.manage"), roleFor(actor, "count.approve"), roleFor(actor, "count.scan")];
  if (roles.includes("WAREHOUSE_MANAGER") || actor.role === "ADMIN") return {};
  if (roles.includes("CEO")) return { status: { in: ["SUBMITTED", "APPROVED"] } };
  if (roles.includes("COUNTER")) return { assignedTo: actor.id, status: { in: ["OPEN", "SUBMITTED"] } };
  return null;
}

export async function listCounts(actor: Actor) {
  const where = countScope(actor);
  if (!where) return [];
  return prisma.countSession.findMany({
    where,
    include: { location: true, quantities: { select: { quantity: true } }, _count: { select: { entries: { where: { voided: false } }, variances: { where: { resolution: null } } } } },
    orderBy: [{ updatedAt: "desc" }],
    take: 100,
  });
}

const SKU_NAMES = { pieceType: true, variant: { include: { model: true, finish: true } } } as const;

/** "كومودينو أورا استاندر" */
export function skuName(k: { pieceType: { nameAr: string }; variant: { model: { nameAr: string }; finish: { nameAr: string } } }) {
  return `${k.pieceType.nameAr} ${k.variant.model.nameAr} ${k.variant.finish.nameAr}`;
}

/**
 * DECISIONS 105: what a quantity count lists. Rows: the pieces recorded at the place (in scope)
 * plus any the counter already typed; `others`: every other active piece in scope, so a piece the
 * system doesn't expect there can be added. Numbers the system expects are never sent here.
 */
export async function countSheet(s: { id: string; locationId: string; scope: string; scopeRef: string | null }) {
  const inScope = s.scope === "CATEGORY" && s.scopeRef ? { variant: { model: { categoryId: s.scopeRef } } } : {};
  const [here, typed] = await Promise.all([
    prisma.stockUnit.groupBy({
      by: ["pieceSkuId"],
      where: { locationId: s.locationId, status: { in: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"] }, pieceSku: inScope },
    }),
    prisma.countQuantity.findMany({ where: { sessionId: s.id }, select: { pieceSkuId: true, quantity: true } }),
  ]);
  const listed = new Set([...here.map((h) => h.pieceSkuId), ...typed.map((t) => t.pieceSkuId)]);
  const skus = await prisma.pieceSku.findMany({
    where: { OR: [{ id: { in: [...listed] } }, { isActive: true, variant: { isActive: true, model: { isActive: true } }, ...inScope }] },
    include: SKU_NAMES,
    orderBy: [{ variant: { model: { nameAr: "asc" } } }, { variant: { finish: { nameAr: "asc" } } }, { pieceType: { nameAr: "asc" } }],
  });
  const qty = new Map(typed.map((t) => [t.pieceSkuId, t.quantity]));
  const row = (k: (typeof skus)[number]) => ({ pieceSkuId: k.id, name: skuName(k), model: `${k.variant.model.nameAr} ${k.variant.finish.nameAr}`, piece: k.pieceType.nameAr, quantity: qty.get(k.id) ?? null });
  return {
    rows: skus.filter((k) => listed.has(k.id)).map(row),
    others: skus.filter((k) => !listed.has(k.id)).map(row),
  };
}

export async function getCount(actor: Actor, id: string) {
  const s = await prisma.countSession.findUnique({
    where: { id },
    include: {
      location: true,
      entries: { where: { voided: false }, orderBy: { createdAt: "desc" }, take: 5, include: { unit: { include: unitInclude } } },
      variances: { include: { unit: { include: unitInclude }, pieceSku: { include: SKU_NAMES } }, orderBy: { kind: "asc" } },
      quantities: { include: { pieceSku: { include: SKU_NAMES } } },
      _count: { select: { entries: { where: { voided: false } } } },
    },
  });
  if (!s) throw new NotFoundError("جلسة الجرد مش موجودة");
  const scope = countScope(actor);
  if (!scope) throw new ForbiddenError();
  if (scope.assignedTo && s.assignedTo !== actor.id) throw new ForbiddenError("الجلسة دي مش متعيّنة ليك");
  const users = await prisma.user.findMany({
    where: { id: { in: [s.createdBy, s.assignedTo, s.approvedBy].filter((x): x is string => !!x) } },
    select: { id: true, nameAr: true },
  });
  const category = s.scope === "CATEGORY" && s.scopeRef ? await prisma.category.findUnique({ where: { id: s.scopeRef } }) : null;
  return {
    ...s,
    categoryName: category?.nameAr ?? null,
    userName: (uid: string | null) => users.find((u) => u.id === uid)?.nameAr ?? "",
  };
}

/** Warehouse manager home feed (W5–W9, R12). */
export async function warehouseFeed() {
  const [ready, fromSuppliers, dispatched, drafts, toApprove, labels, toDeliver, damaged] = await Promise.all([
    prisma.productionRequest.findMany({
      // Upholstery the supplier sent is listed with its supplier below (DECISIONS 110).
      where: { status: "READY", supplierOrderedAt: null },
      include: { branch: true, variant: { include: { model: true, finish: true } }, contract: { select: { contractNumber: true } } },
      orderBy: [{ priority: "desc" }, { readyAt: "asc" }],
      take: 50,
    }),
    // DECISIONS 103/104/110: upholstery ordered from a supplier comes straight to the warehouse.
    // What the supplier sent (READY, its manager pressed "المورد بعته") comes first, in the order
    // it was sent, and is the only part the warehouse can receive; then what is still at the supplier.
    prisma.productionRequest.findMany({
      where: { status: { in: ["READY", "IN_PROGRESS"] }, supplierOrderedAt: { not: null } },
      include: { branch: true, destination: true, variant: { include: { model: true, finish: true } }, contract: { select: { contractNumber: true } }, lines: { include: { pieceSku: { include: { pieceType: true } } } } },
      orderBy: [{ status: "desc" }, { readyAt: "asc" }, { priority: "desc" }, { expectedReadyDate: "asc" }, { supplierOrderedAt: "asc" }],
      take: 300,
    }),
    prisma.transfer.findMany({
      where: { status: "DISPATCHED", toLocation: { type: "WAREHOUSE" } },
      include: { fromLocation: true, _count: { select: { items: { where: { removed: false } } } } },
      take: 50,
    }),
    prisma.transfer.findMany({
      where: { status: "DRAFT" },
      include: { fromLocation: true, toLocation: true, _count: { select: { items: { where: { removed: false } } } } },
      orderBy: { createdAt: "asc" },
      take: 50,
    }),
    prisma.countSession.findMany({ where: { status: "SUBMITTED" }, include: { location: true }, take: 20 }),
    prisma.labelQueue.count({ where: { printedAt: null } }),
    prisma.allocation.groupBy({
      by: ["reservationId"],
      where: { isActive: true, reservation: { status: "APPROVED", contract: { status: "OPEN" } }, unit: { status: { in: ["IN_STOCK", "ON_DISPLAY"] }, location: { type: "WAREHOUSE" } } },
      _count: { _all: true },
    }),
    prisma.stockUnit.count({ where: { status: "DAMAGED", location: { type: "WAREHOUSE" } } }),
  ]);
  const completion = await contractsAwaitingCompletion();
  return {
    ready, fromSuppliers, dispatched, drafts, toApprove, labels,
    deliverReservations: toDeliver.length,
    deliverUnits: toDeliver.reduce((s, r) => s + r._count._all, 0),
    readyContracts: completion.ready,
    waiting: completion.waiting,
    damaged,
  };
}

/**
 * Follow-up 03 D2: open contracts with pieces already reserved in the warehouse, split into the
 * ones ready as a whole and the ones still waiting for other parts (what is ready, what is missing).
 */
export async function contractsAwaitingCompletion(take = 50) {
  const rows = await prisma.allocation.findMany({
    where: { isActive: true, reservation: { status: "APPROVED", contract: { status: "OPEN" } }, unit: { location: { type: "WAREHOUSE" } } },
    select: { reservation: { select: { contractId: true } } },
    distinct: ["reservationId"],
  });
  const ids = [...new Set(rows.map((r) => r.reservation.contractId))];
  const [states, contracts] = await Promise.all([
    contractStates(prisma, ids),
    prisma.contract.findMany({ where: { id: { in: ids } }, select: { id: true, branch: { select: { nameAr: true } } } }),
  ]);
  const branch = new Map(contracts.map((c) => [c.id, c.branch.nameAr]));
  let ready = 0;
  const waiting = [];
  for (const s of states.values()) {
    if (s.ready) {
      ready++;
      continue;
    }
    waiting.push({
      id: s.contractId,
      contractNumber: s.contractNumber,
      branch: branch.get(s.contractId) ?? "",
      reserved: s.reserved,
      owed: s.owed,
      waits: s.waits,
      expected: s.expectedUnknown ? null : s.expectedComplete,
    });
  }
  waiting.sort((a, b) => (a.expected ?? "9999").localeCompare(b.expected ?? "9999"));
  return { ready, waiting: waiting.slice(0, take) };
}
