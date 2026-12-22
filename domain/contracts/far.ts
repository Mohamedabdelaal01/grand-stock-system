/**
 * Far contracts (owner 2026-12-16). A contract whose promised delivery is more than
 * `farContractDays` away holds nothing from stock when it is registered. After the branch
 * manager's approval (immediate when he registers it himself) every missing piece goes to the
 * factory as an automatic CONTRACT request — always, even when the warehouse has it, because
 * making it takes about as long. `farReserveDays` before delivery the housekeeping sweep reserves
 * what the contract still lacks from free stock (the factory's output is already reserved on
 * receipt) and alerts when something is still missing.
 */
import { z } from "zod";
import { prisma, withTx, type Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, factoryManagers, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { supplierDivisions } from "@/config/company";
import { reasonSchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, assertOwnBranch } from "@/lib/permissions";
import { moveUnit } from "@/domain/stock/movements";
import { pickFreeUnits } from "@/domain/reservations/allocate";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { evaluateCoordination } from "@/domain/factory/coordination";
import { sendShortagesToFactory } from "./shortages";
import { notifyOutsideToFactory } from "./outside";
import { addDays, cairoToday, dayLabel, daysBetween, isoOf } from "./dates";
import { requirementStatus } from "./requirements";

/** The day a new contract starts reserving, or null when it is a normal (near) contract. */
export function farReserveFrom(promised: string | null | undefined, s: { farContractDays: number; farReserveDays: number }, today = cairoToday()): string | null {
  if (!promised || s.farContractDays <= 0) return null;
  if (daysBetween(today, promised) <= s.farContractDays) return null;
  return addDays(promised, -s.farReserveDays);
}

/** A contract is "deferred" while it is far and its reserve day has not come yet. */
export function isDeferred(c: { reserveFrom: Date | null; farReservedAt: Date | null; farRejectedAt?: Date | null }, today = cairoToday()): boolean {
  return !!c.reserveFrom && !c.farReservedAt && !c.farRejectedAt && isoOf(c.reserveFrom) > today;
}

/**
 * Send every missing piece of a far contract to the factory (one automatic request per model),
 * and mark the contract approved. Caller holds the contract row lock.
 */
export async function sendFarToFactory(tx: Tx, actor: Actor, contractId: string) {
  const contract = await tx.contract.findUniqueOrThrow({ where: { id: contractId } });
  const promised = contract.promisedDeliveryDate ? isoOf(contract.promisedDeliveryDate) : null;
  const created = await sendShortagesToFactory(tx, actor, contractId, `طلب تلقائي: عقد تسليمه بعيد${promised ? ` (${dayLabel(promised)})` : ""}`);
  await tx.contract.update({ where: { id: contractId }, data: { farApprovedAt: new Date(), farDecidedBy: actor.id, farRejectedAt: null, farRejectReason: null } });
  // DECISIONS 119: its «تصنيع» lines take factory room from now on.
  if (!contract.farApprovedAt) await notifyOutsideToFactory(tx, contractId);
  await audit(tx, actor, "contract.far_to_factory", "contract", contractId, null, { requests: created.map((c) => c.code) });
  return created;
}

export const farDecisionSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  approve: z.boolean(),
  reason: z.string().nullish(),
});

/** The contract branch's manager approves (→ factory) or rejects a far contract. */
export async function decideFarContract(actor: Actor, raw: z.input<typeof farDecisionSchema>) {
  assertCan(actor, "reservation.decide", "الموافقة لمدير الفرع بس");
  const input = farDecisionSchema.parse(raw);
  const reason = input.approve ? null : reasonSchema.parse(input.reason ?? "");
  return idempotent(input.requestId, actor.id, "contract.far_decide", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const c = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!c) throw new NotFoundError("العقد مش موجود");
    assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك");
    if (c.status !== "OPEN") throw new DomainError("العقد ده مقفول");
    if (!c.reserveFrom || c.farApprovedAt || c.farRejectedAt || c.farReservedAt) throw new DomainError("العقد ده اتاخد فيه قرار قبل كده", "NOT_PENDING");
    const link = `/contracts/${c.id}`;
    if (input.approve) {
      const reqs = await sendFarToFactory(tx, actor, c.id);
      await notifyUsers(tx, [c.salesUserId], {
        type: "contract.far_approved",
        titleAr: `عقد ${c.contractNumber} اتبعت للمصنع`,
        bodyAr: `${actor.nameAr} وافق — ${reqs.length} طلب تصنيع، وهيتحجز أوتوماتيك يوم ${dayLabel(c.reserveFrom)}`,
        link,
      });
      await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
      return { status: "APPROVED" as const, requests: reqs.length };
    }
    await tx.contract.update({ where: { id: c.id }, data: { farRejectedAt: new Date(), farDecidedBy: actor.id, farRejectReason: reason } });
    await audit(tx, actor, "contract.far_reject", "contract", c.id, null, { reason });
    await notifyUsers(tx, [c.salesUserId], {
      type: "contract.far_rejected",
      titleAr: `مدير الفرع رفض بعت عقد ${c.contractNumber} للمصنع`,
      bodyAr: `السبب: ${reason}`,
      link,
    });
    await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
    return { status: "REJECTED" as const, requests: 0 };
  });
}

/** Far contracts of a branch still waiting for the manager's decision (inbox). */
export function pendingFarContracts(branchId: string) {
  return prisma.contract.findMany({
    where: { branchId, status: "OPEN", reserveFrom: { not: null }, farApprovedAt: null, farRejectedAt: null, farReservedAt: null },
    include: {
      lines: { include: { variant: { include: { model: true, finish: true } } } },
      outsideItems: { where: { status: "OPEN" }, include: { category: true, displayLocation: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Housekeeping: on the reserve day, reserve what each far contract still lacks (beyond what
 * is delivered, held or reserved) from free stock. Runs once per contract (far_reserved_at).
 */
export async function farReserveSweep(now = new Date()) {
  const today = cairoToday(now);
  const due = await prisma.contract.findMany({
    where: { status: "OPEN", reserveFrom: { lte: new Date(`${today}T00:00:00Z`) }, farReservedAt: null, farRejectedAt: null },
    select: { id: true },
    take: 200,
  });
  let reserved = 0;
  let short = 0;
  for (const d of due) {
    const r = await withTx((tx) => reserveFarContract(tx, d.id, now));
    reserved += r.reserved;
    short += r.missing;
  }
  return { contracts: due.length, reserved, short };
}

async function reserveFarContract(tx: Tx, contractId: string, now: Date) {
  await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId}::uuid FOR UPDATE`;
  const c = await tx.contract.findUnique({ where: { id: contractId } });
  if (!c || c.status !== "OPEN" || c.farReservedAt || c.farRejectedAt || !c.reserveFrom) return { reserved: 0, missing: 0 };
  const actor = SYSTEM_ACTOR;
  const rows = await requirementStatus(tx, [c.id]);
  const reservationId = crypto.randomUUID();
  let reserved = 0;
  let missing = 0;
  for (const r of rows) {
    const need = r.qtyRequired - r.qtyDelivered - r.qtyHeld - r.qtyReserved;
    if (need <= 0) continue;
    const units = await pickFreeUnits(tx, { pieceSkuId: r.pieceSkuId, n: need, branchId: c.branchId, fromDisplay: false, displayAllowed: false });
    if (units.length && !reserved) {
      await tx.reservation.create({
        data: {
          id: reservationId,
          code: await codes.reservation(tx),
          contractId: c.id,
          branchId: c.branchId,
          requestedBy: c.salesUserId,
          source: "FAR_AUTO",
          status: "APPROVED",
          decidedAt: now,
          clientRequestId: crypto.randomUUID(),
        },
      });
    }
    for (const u of units) {
      await moveUnit(tx, actor, u, "RESERVE", { refType: "reservation", refId: reservationId, note: `حجز تلقائي قبل التسليم — عقد ${c.contractNumber}` });
      await tx.allocation.create({ data: { reservationId, requirementId: r.requirementId, unitId: u.id } });
    }
    reserved += units.length;
    // Still owed after stock: pieces the factory has not delivered yet and stock could not cover.
    missing += need - units.length;
  }
  await tx.contract.update({ where: { id: c.id }, data: { farReservedAt: now } });
  await audit(tx, actor, "contract.far_reserve", "contract", c.id, null, { reserved, missing, reservationId: reserved ? reservationId : null });
  const link = `/contracts/${c.id}`;
  const promised = c.promisedDeliveryDate ? dayLabel(c.promisedDeliveryDate) : "";
  const managers = await branchManagers(tx, c.branchId);
  // Owner 2026-12-22 (gap review): on this day ONE alert names everything of the contract that is
  // not in the warehouse yet — the standard pieces nobody has and the «تصنيع» lines (DECISIONS 119)
  // the warehouse has not recorded as arrived.
  const outsideLate = await tx.contractOutsideItem.findMany({
    where: { contractId: c.id, kind: "MADE", status: { not: "CANCELLED" }, arrivedAt: null, handedOverAt: null },
    include: { category: { select: { nameAr: true } }, division: { select: { code: true } } },
    orderBy: { createdAt: "asc" },
  });
  const outsideLine = (o: (typeof outsideLate)[number]) => {
    const fromSupplier = !!o.division && (supplierDivisions as readonly string[]).includes(o.division.code);
    const where =
      o.status === "DONE"
        ? fromSupplier ? `${o.supplier ?? "المورد"} بعته ولسه ما وصلش` : "المصنع خلّصه ولسه ما وصلش"
        : fromSupplier
          ? o.supplierOrderedAt ? `لسه عند ${o.supplier ?? "المورد"}` : "لسه ما اتطلبش من المورد"
          : "لسه في المصنع";
    return `${o.category.nameAr} تصنيع (${where})`;
  };
  const outsideText = outsideLate.map(outsideLine).join("، ");
  if (missing || outsideLate.length) {
    const ceo = (await tx.user.findMany({ where: { role: "CEO", isActive: true }, select: { id: true } })).map((x) => x.id);
    const titleAr = missing
      ? `عقد ${c.contractNumber} تسليمه ${promised} وناقصه ${missing} قطعة`
      : `عقد ${c.contractNumber} تسليمه ${promised} والتصنيع الخاص لسه ما وصلش المخزن`;
    const bodyAr = [
      missing ? `اتحجز ${reserved} قطعة أوتوماتيك، والباقي لسه مش موجود في المخزن ولا وصل من المصنع` : null,
      outsideLate.length ? `${missing ? "وكمان التصنيع الخاص" : "لسه ما وصلش"}: ${outsideText}` : null,
    ]
      .filter(Boolean)
      .join(" — ");
    await notifyUsers(tx, [...managers, c.salesUserId, ...(await warehouseManagers(tx)), ...ceo], { type: "contract.far_short", titleAr, bodyAr, link });
    // The divisions that owe the «تصنيع» lines hear it too (contract number only, like their sheet).
    const divisions = [...new Set(outsideLate.map((o) => o.divisionId).filter((d): d is string => !!d))];
    for (const divisionId of divisions) {
      const own = outsideLate.filter((o) => o.divisionId === divisionId).map(outsideLine).join("، ");
      await notifyUsers(tx, await factoryManagers(tx, [divisionId]), {
        type: "contract.far_short",
        titleAr: `تصنيع خاص لعقد ${c.contractNumber} لازم يكون في المخزن النهارده`,
        bodyAr: `ميعاد العميل ${promised} — ${own}`,
        link: "/factory#outside",
      });
    }
  } else if (reserved) {
    await notifyUsers(tx, [...managers, c.salesUserId], {
      type: "contract.far_reserved",
      titleAr: `اتحجز ${reserved} قطعة أوتوماتيك لعقد ${c.contractNumber}`,
      bodyAr: `قبل التسليم (${promised}) — من المخزن عشان المصنع لسه ما سلّمش`,
      link,
    });
  }
  if (reserved) {
    await notifyIfReadyForDelivery(tx, c.id);
    await emit(tx, { type: "stock" });
  }
  await evaluateCoordination(tx, c.id);
  await emit(tx, { type: "contract", ids: [c.id], branchId: c.branchId });
  return { reserved, missing };
}
