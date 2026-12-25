import type { Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { assertCan } from "@/lib/permissions";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, factoryManagers, notifyUsers } from "@/domain/core/notify";
import { locationName } from "@/domain/notifications/facts";
import { lockUnit, moveUnit } from "@/domain/stock/movements";
import type { ReleasedUnit } from "@/domain/reservations/allocate";
import { cairoToday } from "@/domain/contracts/dates";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";

const MAX_OFFERS_PER_UNIT = 10;

/**
 * W8 / R8: a unit just became FREE. For every CONTRACT production request line of the same
 * piece whose request is still NEW (oldest first), offer the requesting branch manager to
 * assign this unit instead of manufacturing it.
 */
export async function afterRelease(tx: Tx, _actor: Actor, released: ReleasedUnit[]) {
  for (const r of released) {
    const unit = await tx.stockUnit.findUnique({ where: { id: r.unitId }, include: { location: { select: { type: true } }, pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } } });
    if (!unit || unit.commitment !== "FREE" || unit.status !== "IN_STOCK") continue;
    // A custom colour piece is made for its contract; a freed one is not offered (DECISIONS 101).
    if (isCustomFinishCode(unit.pieceSku.variant.finish.code)) continue;
    const lines = await tx.$queryRaw<{ line_id: string; request_id: string; code: string; branch_id: string; contract_number: string | null }[]>`
      SELECT l.id AS line_id, pr.id AS request_id, pr.code, pr.branch_id, c.contract_number
      FROM production_request_lines l
      JOIN production_requests pr ON pr.id = l.request_id
      LEFT JOIN contracts c ON c.id = pr.contract_id
      WHERE l.piece_sku_id = ${unit.pieceSkuId}::uuid
        AND pr.purpose = 'CONTRACT' AND pr.status = 'NEW'
        AND l.qty - l.qty_received > 0
        -- a piece in a showroom is offered to that branch only (DECISIONS 126)
        AND (${unit.location.type !== "BRANCH"} OR pr.branch_id = ${unit.locationId}::uuid)
        -- a far contract before its reserve day takes nothing from stock (owner 2026-12-16)
        AND (c.reserve_from IS NULL OR c.far_reserved_at IS NOT NULL OR c.reserve_from <= ${cairoToday()}::date)
      ORDER BY pr.created_at, l.id
      LIMIT ${MAX_OFFERS_PER_UNIT}`;
    for (const line of lines) {
      const managers = await branchManagers(tx, line.branch_id);
      for (const managerId of managers) {
        const offer = await tx.scheduledOffer.create({
          data: { unitId: unit.id, requestLineId: line.line_id, managerId },
        });
        await notifyUsers(tx, [managerId], {
          type: "freed.offer",
          titleAr: "القطعة بقت متاحة في المخزن — تسكّنها على العقد بدل التصنيع؟",
          bodyAr: `${unit.pieceSku.pieceType.nameAr} ${unit.pieceSku.variant.model.nameAr} ${unit.pieceSku.variant.finish.nameAr} (${unit.serial}) — عقد ${line.contract_number ?? ""} — طلب ${line.code}`,
          link: "/inbox",
          action: { kind: "freed_offer", offerId: offer.id, label: "سكّن من المخزون" },
          event: "stock.freed_offer",
          wa: { params: [1, line.contract_number ?? "-"], path: "inbox" },
        });
      }
    }
  }
}

/**
 * Accept a freed-stock offer: in one transaction, reserve the unit for the request's
 * contract (source FREED_STOCK), reduce the production line, cancel the request when all
 * its lines reach zero, and tell the factory. First manager to act wins.
 */
export async function acceptFreedOffer(actor: Actor, input: { requestId: string; offerId: string }) {
  assertCan(actor, "production.create", "ده لمدير الفرع بس");
  return idempotent(input.requestId, actor.id, "offer.accept", async (tx) => {
    const offer = await tx.scheduledOffer.findUnique({ where: { id: input.offerId } });
    if (!offer) throw new NotFoundError("العرض ده مش موجود");
    if (offer.managerId !== actor.id) throw new ForbiddenError("العرض ده مش ليك");
    const unit = await lockUnit(tx, offer.unitId);
    if (unit.commitment !== "FREE" || unit.status !== "IN_STOCK") {
      await tx.scheduledOffer.updateMany({ where: { unitId: unit.id, status: "OPEN" }, data: { status: "TAKEN", decidedAt: new Date() } });
      throw new DomainError("القطعة اتسكّنت على عقد تاني", "OFFER_TAKEN", 409);
    }
    const place = await tx.location.findUniqueOrThrow({ where: { id: unit.locationId }, select: { type: true, nameAr: true } });
    if (place.type === "BRANCH" && unit.locationId !== actor.locationId) {
      throw new DomainError(`القطعة في ${place.nameAr} — تتاخد من فرع تاني بموافقة مدير الشركة بس`, "OTHER_BRANCH");
    }
    const line = await tx.productionRequestLine.findUnique({ where: { id: offer.requestLineId } });
    if (!line) throw new NotFoundError();
    await tx.$queryRaw`SELECT id FROM production_requests WHERE id = ${line.requestId}::uuid FOR UPDATE`;
    const request = await tx.productionRequest.findUnique({
      where: { id: line.requestId },
      include: { contract: true, lines: true },
    });
    if (!request || !request.contract) throw new NotFoundError();
    if (request.branchId !== actor.locationId) throw new ForbiddenError("الطلب ده مش في فرعك");
    if (request.status !== "NEW") {
      await tx.scheduledOffer.update({ where: { id: offer.id }, data: { status: "EXPIRED", decidedAt: new Date() } });
      throw new DomainError("المصنع بدأ يصنّع الطلب ده خلاص — العرض مبقاش متاح", "OFFER_EXPIRED", 409);
    }
    const freshLine = request.lines.find((l) => l.id === line.id)!;
    if (freshLine.qty - freshLine.qtyReceived <= 0 || !freshLine.requirementId) {
      await tx.scheduledOffer.update({ where: { id: offer.id }, data: { status: "EXPIRED", decidedAt: new Date() } });
      throw new DomainError("السطر ده مبقاش محتاج قطع", "OFFER_EXPIRED", 409);
    }
    const reservation = await tx.reservation.create({
      data: {
        code: await codes.reservation(tx),
        contractId: request.contract.id,
        branchId: request.branchId,
        requestedBy: actor.id,
        source: "FREED_STOCK",
        status: "APPROVED",
        decidedBy: actor.id,
        decidedAt: new Date(),
        clientRequestId: input.requestId,
      },
    });
    await moveUnit(tx, actor, unit, "RESERVE", {
      refType: "reservation",
      refId: reservation.id,
      note: `من المخزون بدل التصنيع — عقد ${request.contract.contractNumber}`,
    });
    await tx.allocation.create({
      data: { reservationId: reservation.id, requirementId: freshLine.requirementId, unitId: unit.id },
    });
    await tx.productionRequestLine.update({ where: { id: freshLine.id }, data: { qty: { decrement: 1 } } });
    const remaining = request.lines.reduce(
      (s, l) => s + (l.id === freshLine.id ? l.qty - 1 - l.qtyReceived : l.qty - l.qtyReceived),
      0,
    );
    let requestCancelled = false;
    if (remaining <= 0) {
      await tx.productionRequest.update({
        where: { id: request.id },
        data: { status: "CANCELLED", cancelReason: "كل القطع اتسكّنت من المخزون", cancelledAt: new Date() },
      });
      requestCancelled = true;
    }
    await tx.scheduledOffer.update({ where: { id: offer.id }, data: { status: "ACCEPTED", decidedAt: new Date() } });
    await tx.scheduledOffer.updateMany({
      where: { unitId: unit.id, status: "OPEN", id: { not: offer.id } },
      data: { status: "TAKEN", decidedAt: new Date() },
    });
    await audit(tx, actor, "offer.accept", "production_request", request.id, { lineQty: freshLine.qty }, {
      lineQty: freshLine.qty - 1,
      unitId: unit.id,
      reservationId: reservation.id,
      requestCancelled,
    });
    await notifyUsers(tx, await factoryManagers(tx, request.divisionId), {
      type: requestCancelled ? "production.cancelled" : "production.reduced",
      titleAr: requestCancelled ? `طلب ${request.code} اتلغى` : `طلب ${request.code} قلّ قطعة`,
      bodyAr: requestCancelled
        ? "كل القطع اتسكّنت من المخزون — مش محتاج يتصنّع"
        : `قطعة اتسكّنت من المخزون بدل التصنيع — عقد ${request.contract.contractNumber}`,
      link: `/production/${request.id}`,
      event: "production.cancelled_by_branch",
      wa: {
        params: [request.code, await locationName(tx, request.branchId), "قطع اتسكّنت من المخزون بدل التصنيع"],
        path: `/production/${request.id}`,
      },
    });
    await emit(tx, { type: "production", ids: [request.id] });
    await emit(tx, { type: "reservation", ids: [request.contract.id], branchId: request.branchId });
    await emit(tx, { type: "stock" });
    return { reservationId: reservation.id, requestCancelled };
  });
}

export async function dismissFreedOffer(actor: Actor, input: { offerId: string }) {
  const { prisma } = await import("@/lib/db");
  const offer = await prisma.scheduledOffer.findUnique({ where: { id: input.offerId } });
  if (!offer || offer.managerId !== actor.id) throw new ForbiddenError();
  if (offer.status === "OPEN") {
    await prisma.$transaction(async (tx) => {
      await tx.scheduledOffer.update({ where: { id: offer.id }, data: { status: "DISMISSED", decidedAt: new Date() } });
      await audit(tx, actor, "offer.dismiss", "freed_stock_offer", offer.id, { status: "OPEN" }, { status: "DISMISSED" });
    });
  }
}

/** Offers stop once a request leaves NEW. */
export async function closeOffersForRequest(tx: Tx, requestId: string) {
  await tx.$executeRaw`
    UPDATE freed_stock_offers SET status = 'EXPIRED', decided_at = now()
    WHERE status = 'OPEN' AND request_line_id IN (SELECT id FROM production_request_lines WHERE request_id = ${requestId}::uuid)`;
}
