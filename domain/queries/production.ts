import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { canSeeCustomerPhone, scopeProduction } from "@/lib/permissions";
import { rejectionsForRequest } from "./quality";
import { supplierDivisions } from "@/config/company";
import { getSettings } from "@/domain/core/settings";
import { cairoToday } from "@/domain/contracts/dates";
import { pendingStart, workStartDay } from "@/domain/factory/start-day";

/** Open contracts of a branch with their current shortages, grouped by variant (prefill for W4). */
export async function branchShortages(branchId: string) {
  const rows = await prisma.$queryRaw<
    { contract_id: string; contract_number: string; customer_name: string; promised: string | null; requirement_id: string; piece_sku_id: string; variant_id: string; piece_name: string; qty_short: number }[]
  >`
    SELECT c.id AS contract_id, c.contract_number, c.customer_name, to_char(c.promised_delivery_date, 'YYYY-MM-DD') AS promised, v.requirement_id, v.piece_sku_id,
           ps.variant_id, pt.name_ar AS piece_name, v.qty_short
    FROM v_requirement_status v
    JOIN contracts c ON c.id = v.contract_id
    JOIN piece_skus ps ON ps.id = v.piece_sku_id
    JOIN piece_types pt ON pt.id = ps.piece_type_id
    WHERE c.branch_id = ${branchId}::uuid AND c.status = 'OPEN' AND v.qty_short > 0
    ORDER BY c.created_at, pt.name_ar`;
  const map = new Map<string, { id: string; number: string; customer: string; promised: string | null; variants: Record<string, { requirementId: string; pieceSkuId: string; pieceName: string; short: number }[]> }>();
  for (const r of rows) {
    const c = map.get(r.contract_id) ?? { id: r.contract_id, number: r.contract_number, customer: r.customer_name, promised: r.promised, variants: {} };
    (c.variants[r.variant_id] ??= []).push({ requirementId: r.requirement_id, pieceSkuId: r.piece_sku_id, pieceName: r.piece_name, short: r.qty_short });
    map.set(r.contract_id, c);
  }
  return [...map.values()];
}

const include = {
  division: true,
  branch: true,
  destination: true,
  contract: true,
  attachment: true,
  variant: { include: { model: { include: { category: true } }, finish: true } },
  lines: { include: { pieceSku: { include: { pieceType: true } } } },
} satisfies Prisma.ProductionRequestInclude;

export async function listProduction(
  actor: Actor,
  opts: { status?: string[]; take?: number; branchId?: string; modelId?: string; divisionId?: string; contractIds?: string[] } = {},
) {
  const rows = await prisma.productionRequest.findMany({
    where: {
      AND: [
        scopeProduction(actor),
        opts.status ? { status: { in: opts.status as never } } : {},
        opts.branchId ? { branchId: opts.branchId } : {},
        opts.modelId ? { variant: { modelId: opts.modelId } } : {},
        opts.divisionId ? { divisionId: opts.divisionId } : {},
        opts.contractIds ? { contractId: { in: opts.contractIds } } : {},
      ],
    },
    include,
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    take: opts.take ?? 300,
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } } });
  return rows.map((r) => ({
    ...r,
    contract: r.contract ? { ...r.contract, customerPhone: canSeeCustomerPhone(actor) ? r.contract.customerPhone : null } : null,
    requesterName: users.find((u) => u.id === r.requestedBy)?.nameAr ?? "",
  }));
}

export async function getProduction(actor: Actor, id: string) {
  const r = await prisma.productionRequest.findFirst({
    where: { AND: [{ id }, scopeProduction(actor)] },
    include: { ...include, receipts: { include: { lines: true, warehouse: true }, orderBy: { createdAt: "asc" } }, transfers: true },
  });
  if (!r) {
    // Follow-up 03: the other division's request is a clear 403, not a missing page.
    if (actor.role === "FACTORY_MANAGER" && (await prisma.productionRequest.count({ where: { id } }))) {
      throw new ForbiddenError("الطلب ده تبع القسم التاني في المصنع");
    }
    throw new NotFoundError("طلب التصنيع مش موجود أو مش من صلاحيتك");
  }
  const [requester, timeline, receivedMoves, rejections] = await Promise.all([
    prisma.user.findUnique({ where: { id: r.requestedBy } }),
    prisma.auditLog.findMany({ where: { entityType: "production_request", entityId: r.id }, orderBy: { id: "asc" } }),
    r.receipts.length
      ? prisma.stockMovement.findMany({ where: { refType: "production_receipt", refId: { in: r.receipts.map((x) => x.id) } }, select: { unitId: true } })
      : Promise.resolve([]),
    rejectionsForRequest(r.id),
  ]);
  const actorIds = [...new Set(timeline.map((t) => t.userId).filter((x): x is string => !!x))];
  const actors = await prisma.user.findMany({ where: { id: { in: actorIds } } });
  return {
    ...r,
    contract: r.contract ? { ...r.contract, customerPhone: canSeeCustomerPhone(actor) ? r.contract.customerPhone : null } : null,
    requesterName: requester?.nameAr ?? "",
    receivedUnitIds: [...new Set(receivedMoves.map((m) => m.unitId))],
    rejections,
    timeline: timeline.map((t) => ({ ...t, id: t.id.toString(), userName: actors.find((a) => a.id === t.userId)?.nameAr ?? "السيستم" })),
  };
}

/** W6: factory demand = open requests, grouped by model+finish, with free warehouse stock for info. */
export async function factoryDemand(divisionId?: string | null) {
  const rows = await prisma.$queryRaw<
    { variant_id: string; piece_sku_id: string; qty_new: number; qty_in_progress: number; qty_ready_not_received: number; requests_count: number; oldest_request_at: Date; free_in_warehouses_now: number }[]
  >`SELECT * FROM v_factory_demand`;
  const variantIds = [...new Set(rows.map((r) => r.variant_id))];
  const variants = await prisma.variant.findMany({
    where: { id: { in: variantIds }, ...(divisionId ? { model: { category: { divisionId } } } : {}) },
    include: { model: { include: { category: true } }, finish: true, pieces: { include: { pieceType: true } } },
  });
  const reqCounts = await prisma.productionRequest.groupBy({
    by: ["variantId"],
    where: { status: { in: ["NEW", "IN_PROGRESS", "READY"] }, ...(divisionId ? { divisionId } : {}) },
    _count: { _all: true },
    _min: { createdAt: true },
  });
  return variants
    .map((v) => {
      const mine = rows.filter((r) => r.variant_id === v.id);
      const pieces = v.pieces
        .filter((p) => mine.some((m) => m.piece_sku_id === p.id))
        .map((p) => {
          const m = mine.find((x) => x.piece_sku_id === p.id)!;
          return {
            pieceSkuId: p.id,
            name: p.pieceType.nameAr,
            qtyPerSet: p.qtyPerSet,
            qtyNew: m.qty_new,
            qtyInProgress: m.qty_in_progress,
            qtyReady: m.qty_ready_not_received,
            freeNow: m.free_in_warehouses_now,
          };
        });
      // Roll new demand into full sets + loose pieces.
      const setPieces = v.pieces.filter((p) => p.isActive);
      const newBy = (id: string) => pieces.find((p) => p.pieceSkuId === id)?.qtyNew ?? 0;
      const sets = setPieces.length ? Math.min(...setPieces.map((p) => Math.floor(newBy(p.id) / p.qtyPerSet))) : 0;
      const loose = pieces
        .map((p) => ({ name: p.name, qty: p.qtyNew - sets * p.qtyPerSet }))
        .filter((p) => p.qty > 0);
      const rc = reqCounts.find((r) => r.variantId === v.id);
      return {
        variantId: v.id,
        model: v.model.nameAr,
        category: v.model.category.nameAr,
        finish: v.finish.nameAr,
        sets,
        loose,
        inProgress: pieces.reduce((s, p) => s + p.qtyInProgress, 0),
        ready: pieces.reduce((s, p) => s + p.qtyReady, 0),
        freeNow: pieces.reduce((s, p) => s + p.freeNow, 0),
        pieces,
        requests: rc?._count._all ?? 0,
        oldest: rc?._min.createdAt ?? null,
      };
    })
    .sort((a, b) => (a.oldest?.getTime() ?? 0) - (b.oldest?.getTime() ?? 0));
}

export interface SheetRow {
  id: string;
  code: string;
  contractNumber: string | null;
  purpose: "CONTRACT" | "DISPLAY" | "STOCK";
  model: string;
  finish: string;
  pieces: string;
  branch: string;
  /** The contract's promised day, else the request's "needed by" (YYYY-MM-DD). */
  deliveryDate: string | null;
  status: "NEW" | "IN_PROGRESS" | "READY" | "RECEIVED" | "CANCELLED";
  /**
   * Where it stands, in words (DECISIONS 103): after receipt, where it ended up — "اتسلّم في
   * المخزن", or for a showroom display "في الطريق لـ <branch>" until that showroom receives it.
   */
  statusText: string;
  supplier: string | null;
  /** Cairo day of "اتطلب من المورد" (YYYY-MM-DD). */
  orderedDay: string | null;
  supplierOn: boolean;
  /** Far contract, still waiting: the day to start (order from the supplier), if still ahead. */
  startOn: string | null;
  expected: string | null;
  note: string | null;
  urgent: boolean;
  createdAt: string;
  /** Cairo day the contract was written (the request's own day without a contract), YYYY-MM-DD. */
  createdDay: string;
}

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Owner 2026-12-19 (DECISIONS 102): the factory's "طلبات الفروع" as one sheet, one row per request
 * like the old delivery sheet. Every open request, plus the ones closed in the last `closedDays`.
 * `supplierOn`: the request's division picks a supplier (`supplierDivisions`, انتريهات وركنات).
 */
export async function factorySheet(actor: Actor, divisionId?: string | null, closedDays = 30): Promise<SheetRow[]> {
  const since = new Date(Date.now() - closedDays * 86_400_000);
  const rows = await prisma.productionRequest.findMany({
    where: {
      AND: [
        scopeProduction(actor),
        divisionId ? { divisionId } : {},
        { OR: [{ status: { in: ["NEW", "IN_PROGRESS", "READY"] } }, { updatedAt: { gte: since } }] },
      ],
    },
    include: {
      branch: true,
      division: { select: { code: true } },
      contract: { select: { contractNumber: true, promisedDeliveryDate: true, createdAt: true, reserveFrom: true } },
      transfers: { where: { status: { not: "CANCELLED" } }, include: { toLocation: true }, orderBy: { createdAt: "desc" }, take: 1 },
      variant: { include: { model: true, finish: true } },
      lines: { include: { pieceSku: { include: { pieceType: true } } } },
    },
    orderBy: [{ createdAt: "asc" }],
    take: 1000,
  });
  const settings = await getSettings(prisma);
  const today = cairoToday();
  // Owner 2026-12-21: far work starts so it reaches the warehouse 3 days before the customer's day.
  const startOn = (r: (typeof rows)[number]) =>
    r.status === "NEW" && r.purpose === "CONTRACT" && r.contract?.reserveFrom && r.contract.promisedDeliveryDate
      ? pendingStart(workStartDay({ promised: day(r.contract.promisedDeliveryDate), divisionCode: r.division.code, custom: false }, settings), today)
      : null;
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    startOn: startOn(r),
    contractNumber: r.contract?.contractNumber ?? null,
    purpose: r.purpose,
    model: r.variant.model.nameAr,
    finish: r.variant.finish.nameAr,
    pieces: r.lines.map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty}`).join("، "),
    branch: r.branch.nameAr,
    deliveryDate: day(r.contract?.promisedDeliveryDate) ?? day(r.neededBy),
    status: r.status,
    statusText: sheetStatusText(r.status, r.purpose, r.transfers[0], !!r.supplierOrderedAt),
    supplier: r.supplier,
    orderedDay: r.supplierOrderedAt ? cairoDayOf(r.supplierOrderedAt) : null,
    supplierOn: (supplierDivisions as readonly string[]).includes(r.division.code),
    expected: day(r.expectedReadyDate),
    note: r.factoryNote,
    urgent: r.priority === "URGENT",
    createdAt: r.createdAt.toISOString(),
    createdDay: cairoDayOf(r.contract?.createdAt ?? r.createdAt),
  }));
}

const cairoDayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

const STATUS_TEXT = { NEW: "جديد", IN_PROGRESS: "تحت التصنيع", READY: "جاهز للاستلام", RECEIVED: "اتسلّم في المخزن", CANCELLED: "ملغي" } as const;

export function sheetStatusText(
  status: SheetRow["status"],
  purpose: SheetRow["purpose"],
  transfer?: { status: string; toLocation: { nameAr: string } } | null,
  viaSupplier = false,
): string {
  if (status === "RECEIVED" && purpose === "DISPLAY" && transfer) {
    return transfer.status === "RECEIVED" ? `اتسلّم في ${transfer.toLocation.nameAr}` : `في الطريق لـ ${transfer.toLocation.nameAr}`;
  }
  // DECISIONS 110: ordered from a supplier → "عند المورد", then "المورد بعته" until the warehouse receives.
  if (viaSupplier && status === "IN_PROGRESS") return "عند المورد";
  if (viaSupplier && status === "READY") return "المورد بعته — في الطريق للمخزن";
  return STATUS_TEXT[status];
}
