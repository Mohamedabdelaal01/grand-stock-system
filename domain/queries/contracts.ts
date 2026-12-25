import { pendingFloorWhere } from "@/domain/contracts/floor";
import { contractStates } from "@/domain/contracts/readiness";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { NotFoundError } from "@/domain/core/errors";
import { actsAs, canSeeCustomerPhone, scopeContracts } from "@/lib/permissions";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";
import { requirementStatus } from "@/domain/contracts/requirements";
import { addDays, cairoToday, isoOf } from "@/domain/contracts/dates";

export type SegmentKind = "held" | "reserved" | "ready" | "production" | "delivered" | "returned" | "short";

export interface Segment {
  kind: SegmentKind;
  qty: number;
  holdExpiresAt?: Date | null;
  productionStatus?: string;
  expectedReadyDate?: Date | null;
  productionCode?: string;
  productionId?: string;
}

export interface PieceProgress {
  requirementId: string;
  pieceSkuId: string;
  pieceName: string;
  modelName: string;
  modelImage: string | null;
  finishName: string;
  variantId: string;
  /** Custom colour: made by the factory for this contract, never filled from stock (DECISIONS 101). */
  custom: boolean;
  qtyRequired: number;
  qtyDelivered: number;
  qtyShort: number;
  segments: Segment[];
  units: { id: string; serial: string; status: string; commitment: string; location: string; reservationStatus: string }[];
}

export const SEGMENT_AR: Record<SegmentKind, string> = {
  held: "ممسوك بانتظار الموافقة",
  reserved: "متسكّن",
  ready: "جاهز للتسليم",
  production: "تحت التصنيع",
  delivered: "اتسلّم",
  returned: "مرتجع — مستني قرار",
  short: "ناقص",
};

/** Build the per-piece progress line of a set of contracts (W1–W9 at a glance). */
export async function contractProgress(contractIds: string[]): Promise<Map<string, PieceProgress[]>> {
  const out = new Map<string, PieceProgress[]>();
  if (!contractIds.length) return out;
  const [status, reqs, allocs, prodLines, pendingReturns] = await Promise.all([
    requirementStatus(prisma, contractIds),
    prisma.contractRequirement.findMany({
      where: { contractId: { in: contractIds } },
      include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
      orderBy: [{ contractLineId: "asc" }, { id: "asc" }],
    }),
    prisma.allocation.findMany({
      where: { isActive: true, requirement: { contractId: { in: contractIds } } },
      include: { reservation: true, unit: { include: { location: true } } },
    }),
    prisma.productionRequestLine.findMany({
      where: { requirement: { contractId: { in: contractIds } }, request: { status: { in: ["NEW", "IN_PROGRESS", "READY"] } } },
      include: { request: true },
    }),
    prisma.customerReturnItem.groupBy({
      by: ["requirementId"],
      where: { requirement: { contractId: { in: contractIds } }, customerReturn: { status: "PENDING_DECISION" } },
      _count: { _all: true },
    }),
  ]);
  const returnedBy = new Map(pendingReturns.map((r) => [r.requirementId, r._count._all]));
  const byReq = new Map(status.map((s) => [s.requirementId, s]));
  for (const r of reqs) {
    const s = byReq.get(r.id)!;
    const segs: Segment[] = [];
    const my = allocs.filter((a) => a.requirementId === r.id);
    const held = my.filter((a) => a.reservation.status === "PENDING");
    if (held.length) {
      const exp = held.map((a) => a.reservation.holdExpiresAt).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0];
      segs.push({ kind: "held", qty: held.length, holdExpiresAt: exp ?? null });
    }
    const approved = my.filter((a) => a.reservation.status === "APPROVED");
    const ready = approved.filter((a) => a.unit.status === "IN_STOCK" || a.unit.status === "ON_DISPLAY").length;
    if (ready) segs.push({ kind: "ready", qty: ready });
    if (approved.length - ready) segs.push({ kind: "reserved", qty: approved.length - ready });
    for (const l of prodLines.filter((p) => p.requirementId === r.id)) {
      const q = l.qty - l.qtyReceived;
      if (q > 0)
        segs.push({
          kind: "production",
          qty: q,
          productionStatus: l.request.status,
          expectedReadyDate: l.request.expectedReadyDate,
          productionCode: l.request.code,
          productionId: l.request.id,
        });
    }
    // A returned piece still counts as delivered until the branch manager decides (C3/C4).
    const returned = returnedBy.get(r.id) ?? 0;
    if (r.qtyDelivered - returned > 0) segs.push({ kind: "delivered", qty: r.qtyDelivered - returned });
    if (returned) segs.push({ kind: "returned", qty: returned });
    if (s.qtyShort) segs.push({ kind: "short", qty: s.qtyShort });
    const list = out.get(r.contractId) ?? [];
    list.push({
      requirementId: r.id,
      pieceSkuId: r.pieceSkuId,
      pieceName: r.pieceSku.pieceType.nameAr,
      modelName: r.pieceSku.variant.model.nameAr,
      modelImage: r.pieceSku.variant.model.imageUrl,
      finishName: r.pieceSku.variant.finish.nameAr,
      variantId: r.pieceSku.variantId,
      custom: isCustomFinishCode(r.pieceSku.variant.finish.code),
      qtyRequired: r.qtyRequired,
      qtyDelivered: r.qtyDelivered,
      qtyShort: s.qtyShort,
      segments: segs,
      units: my.map((a) => ({
        id: a.unit.id,
        serial: a.unit.serial,
        status: a.unit.status,
        commitment: a.unit.commitment,
        location: a.unit.location.nameAr,
        reservationStatus: a.reservation.status,
      })),
    });
    out.set(r.contractId, list);
  }
  return out;
}

export async function listContracts(
  actor: Actor,
  opts: { q?: string; status?: "OPEN" | "DELIVERED" | "CANCELLED" | "ALL"; take?: number; branchId?: string; salesUserId?: string; ids?: string[]; order?: "newest" | "ids" } = {},
) {
  const where: Prisma.ContractWhereInput = {
    AND: [
      scopeContracts(actor),
      opts.status && opts.status !== "ALL" ? { status: opts.status } : {},
      opts.branchId ? { branchId: opts.branchId } : {},
      opts.salesUserId ? { salesUserId: opts.salesUserId } : {},
      opts.ids ? { id: { in: opts.ids } } : {},
      opts.q
        ? {
            OR: [
              { contractNumber: { contains: opts.q } },
              { customerName: { contains: opts.q, mode: "insensitive" } },
              ...(canSeeCustomerPhone(actor) ? [{ customerPhone: { contains: opts.q } }] : []),
            ],
          }
        : {},
    ],
  };
  const contracts = await prisma.contract.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: opts.order === "ids" ? Math.max(opts.take ?? 100, 300) : (opts.take ?? 100),
    include: { branch: true },
  });
  if (opts.order === "ids" && opts.ids) {
    const at = new Map(opts.ids.map((id, i) => [id, i]));
    contracts.sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  }
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(contracts.map((c) => c.salesUserId))] } } });
  const progress = await contractProgress(contracts.map((c) => c.id));
  return contracts.map((c) => ({
    ...c,
    customerPhone: canSeeCustomerPhone(actor) ? c.customerPhone : null,
    salesName: users.find((u) => u.id === c.salesUserId)?.nameAr ?? "",
    pieces: progress.get(c.id) ?? [],
  }));
}

export async function getContract(actor: Actor, id: string) {
  const c = await prisma.contract.findFirst({
    where: { AND: [{ id }, scopeContracts(actor)] },
    include: {
      branch: true,
      lines: { include: { variant: { include: { model: true, finish: true } }, pieceSku: { include: { pieceType: true } } }, orderBy: { createdAt: "asc" } },
      reservations: { orderBy: { createdAt: "desc" }, include: { allocations: { where: { isActive: true } }, approverLocation: { select: { nameAr: true } } } },
      prodRequests: { orderBy: { createdAt: "desc" }, include: { variant: { include: { model: true, finish: true } }, lines: { include: { pieceSku: { include: { pieceType: true } } } } } },
    },
  });
  if (!c) throw new NotFoundError("العقد مش موجود أو مش من صلاحيتك");
  const users = await prisma.user.findMany({
    where: { id: { in: [c.salesUserId, ...c.reservations.map((r) => r.requestedBy), ...c.reservations.map((r) => r.decidedBy).filter((x): x is string => !!x)] } },
  });
  const progress = (await contractProgress([c.id])).get(c.id) ?? [];
  return {
    ...c,
    customerPhone: canSeeCustomerPhone(actor) ? c.customerPhone : null,
    salesName: users.find((u) => u.id === c.salesUserId)?.nameAr ?? "",
    userName: (id: string | null) => users.find((u) => u.id === id)?.nameAr ?? "",
    pieces: progress,
  };
}

/** Contracts with deliverable units at a location type (for the delivery picker). */
export async function deliverableContracts(actor: Actor, q?: string) {
  const locFilter: Prisma.StockUnitWhereInput =
    actsAs(actor, "delivery.deliver", "WAREHOUSE_MANAGER") ? { location: { type: "WAREHOUSE" } } : { locationId: actor.locationId ?? "-" };
  const allocs = await prisma.allocation.findMany({
    where: {
      isActive: true,
      reservation: { status: "APPROVED", contract: { status: "OPEN", ...(q ? { contractNumber: { contains: q } } : {}) } },
      unit: { status: { in: ["IN_STOCK", "ON_DISPLAY"] }, ...locFilter },
    },
    include: { reservation: { include: { contract: { include: { branch: true } } } } },
    take: 500,
  });
  const map = new Map<string, { id: string; contractNumber: string; customerName: string; branch: string; units: number; partial: boolean }>();
  for (const a of allocs) {
    const c = a.reservation.contract;
    const e = map.get(c.id) ?? { id: c.id, contractNumber: c.contractNumber, customerName: c.customerName, branch: c.branch.nameAr, units: 0, partial: false };
    e.units++;
    map.set(c.id, e);
  }
  // Follow-up 03 D3: only contracts that are ready as a whole (nothing in transit; DECISIONS 93:
  // each place lists its own part), or that carry the branch manager's partial-delivery approval.
  const states = await contractStates(prisma, [...map.keys()]);
  const settings = await getSettings(prisma);
  const approvals = settings.partialDeliveryException
    ? new Set((await prisma.partialDeliveryApproval.findMany({ where: { contractId: { in: [...map.keys()] }, usedAt: null, expiresAt: { gt: new Date() } }, select: { contractId: true } })).map((a) => a.contractId))
    : new Set<string>();
  const out = [];
  for (const e of map.values()) {
    const s = states.get(e.id);
    if (s?.ready) out.push(e);
    else if (approvals.has(e.id)) out.push({ ...e, partial: true });
  }
  return out;
}

/**
 * Owner 2026-12-21: the contracts page splits into tabs so the warehouse manager (and everyone
 * who sees contracts) can tell at a glance what is short, what is complete, what is due and what
 * was delivered. «المفروض تتسلّم» = open, customer date today or earlier, or within DUE_DAYS.
 */
export const CONTRACT_VIEWS = ["open", "short", "ready", "due", "delivered", "cancelled", "all"] as const;
export type ContractView = (typeof CONTRACT_VIEWS)[number];
export const DUE_DAYS = 7;

export function parseContractView(view?: string, legacyStatus?: string): ContractView {
  if (view && (CONTRACT_VIEWS as readonly string[]).includes(view)) return view as ContractView;
  const legacy: Record<string, ContractView> = { OPEN: "open", DELIVERED: "delivered", CANCELLED: "cancelled", ALL: "all" };
  return (legacyStatus && legacy[legacyStatus]) || "open";
}

export async function contractViews(actor: Actor, opts: { branchId?: string; salesUserId?: string } = {}, today = cairoToday()) {
  const base: Prisma.ContractWhereInput = {
    AND: [scopeContracts(actor), opts.branchId ? { branchId: opts.branchId } : {}, opts.salesUserId ? { salesUserId: opts.salesUserId } : {}],
  };
  const [open, delivered, cancelled] = await Promise.all([
    prisma.contract.findMany({ where: { AND: [base, { status: "OPEN" }] }, select: { id: true, promisedDeliveryDate: true } }),
    prisma.contract.count({ where: { AND: [base, { status: "DELIVERED" }] } }),
    prisma.contract.count({ where: { AND: [base, { status: "CANCELLED" }] } }),
  ]);
  const states = await contractStates(prisma, open.map((c) => c.id), today);
  const dueBy = addDays(today, DUE_DAYS);
  const ready = open.filter((c) => states.get(c.id)?.ready).map((c) => c.id);
  // DECISIONS 119: a contract with outside lines only owes the warehouse nothing: neither short nor ready.
  const short = open.filter((c) => { const s = states.get(c.id); return !s?.ready && (s?.owed ?? 0) > 0; }).map((c) => c.id);
  const due = open
    .filter((c) => c.promisedDeliveryDate && isoOf(c.promisedDeliveryDate) <= dueBy)
    .sort((a, b) => a.promisedDeliveryDate!.getTime() - b.promisedDeliveryDate!.getTime())
    .map((c) => c.id);
  const counts: Record<ContractView, number> = {
    open: open.length,
    short: short.length,
    ready: ready.length,
    due: due.length,
    delivered,
    cancelled,
    all: open.length + delivered + cancelled,
  };
  const late = open.filter((c) => states.get(c.id)?.late).map((c) => c.id);
  return { counts, ids: { short, ready, due, late } };
}

/** Open contracts still waiting for a yes: a pending hold, or a far contract not sent to the factory yet. */
export async function waitingApprovalIds(actor: Actor): Promise<string[]> {
  const rows = await prisma.contract.findMany({
    where: {
      AND: [
        scopeContracts(actor),
        { status: "OPEN" },
        {
          OR: [
            { reservations: { some: { status: "PENDING", holdExpiresAt: { gt: new Date() } } } },
            { reserveFrom: { not: null }, farApprovedAt: null, farRejectedAt: null, farReservedAt: null },
            { outsideItems: { some: pendingFloorWhere } },
          ],
        },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}
