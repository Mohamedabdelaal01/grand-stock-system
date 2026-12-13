import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, notifyUsers } from "@/domain/core/notify";
import { normalizeDigits } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { lockUnit, moveUnit } from "@/domain/stock/movements";

/** Accepts a scanned QR payload, a serial or a qr token; returns the lookup value. */
export function parseScan(raw: string): { serial?: string; token?: string } {
  const s = normalizeDigits(raw).trim();
  // Current labels: GRAND:U-000123:<token> (no domain inside, so labels outlive any address change).
  const g = s.match(/^GRAND:U-?\d+:([0-9a-f-]{36})$/i);
  if (g) return { token: g[1]!.toLowerCase() };
  // Older labels encoded a URL (…/u/<token>); they keep working whatever the domain.
  const m = s.match(/(?:\/u\/|token=)([0-9a-f-]{36})/i);
  if (m) return { token: m[1]!.toLowerCase() };
  if (/^[0-9a-f-]{36}$/i.test(s)) return { token: s.toLowerCase() };
  const serial = s.toUpperCase().replace(/\s/g, "");
  if (/^\d+$/.test(serial)) return { serial: `U-${serial.padStart(6, "0")}` };
  if (/^U-?\d+$/.test(serial)) return { serial: `U-${serial.replace(/^U-?/, "").padStart(6, "0")}` };
  return { serial };
}

/**
 * W9 / R9: deliver one scanned unit against a contract. Only units with an active APPROVED
 * allocation to that contract are accepted. Warehouse manager delivers units in warehouses;
 * branch manager delivers units in his own branch. Partial delivery is allowed.
 */
export async function deliverScan(actor: Actor, input: { requestId: string; contractId: string; scan: string }) {
  assertCan(actor, "delivery.deliver", "التسليم لمدير المخزن أو مدير الفرع بس");
  const q = parseScan(input.scan);
  return idempotent(input.requestId, actor.id, "delivery.scan", async (tx) => {
    const unitRow = await tx.stockUnit.findFirst({
      where: q.token ? { qrToken: q.token } : { serial: q.serial },
      include: { location: true, pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
    });
    if (!unitRow) throw new DomainError("الكود ده مش متسجل عندنا — اكتب السيريال يدوي", "UNKNOWN_UNIT", 404);
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const contract = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!contract) throw new NotFoundError("العقد مش موجود");
    if (contract.status !== "OPEN") throw new DomainError("العقد ده مقفول");
    const unit = await lockUnit(tx, unitRow.id);
    const alloc = await tx.allocation.findFirst({
      where: { unitId: unit.id, isActive: true },
      include: { reservation: true, requirement: true },
    });
    if (!alloc || alloc.reservation.contractId !== contract.id) {
      throw new DomainError(`القطعة ${unit.serial} مش متسكّنة على العقد ده`, "WRONG_UNIT");
    }
    if (alloc.reservation.status !== "APPROVED") {
      throw new DomainError(`القطعة ${unit.serial} لسه مستنية موافقة مدير الفرع`, "NOT_APPROVED");
    }
    if (actor.role === "WAREHOUSE_MANAGER" && unitRow.location.type !== "WAREHOUSE") {
      throw new ForbiddenError(`القطعة دي في ${unitRow.location.nameAr} — مدير الفرع هو اللي يسلّمها`);
    }
    if (actor.role === "BRANCH_MANAGER" && unitRow.locationId !== actor.locationId) {
      throw new ForbiddenError(`القطعة دي في ${unitRow.location.nameAr} مش في فرعك`);
    }
    if (unit.status === "IN_TRANSIT") throw new DomainError("القطعة دي لسه في الطريق — استلمها الأول");
    await moveUnit(tx, actor, unit, "DELIVER", { refType: "contract", refId: contract.id, note: `تسليم عقد ${contract.contractNumber}` });
    await tx.allocation.update({
      where: { id: alloc.id },
      data: { isActive: false, releasedAt: new Date(), releaseReason: "اتسلّمت للعميل" },
    });
    await tx.contractRequirement.update({ where: { id: alloc.requirementId }, data: { qtyDelivered: { increment: 1 } } });
    const reqs = await tx.contractRequirement.findMany({ where: { contractId: contract.id } });
    const done = reqs.every((r) => r.qtyDelivered >= r.qtyRequired);
    if (done) {
      await tx.contract.update({ where: { id: contract.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
      await notifyUsers(tx, [contract.salesUserId, ...(await branchManagers(tx, contract.branchId))], {
        type: "contract.delivered",
        titleAr: `عقد ${contract.contractNumber} اتسلّم بالكامل`,
        bodyAr: contract.customerName,
        link: `/contracts/${contract.id}`,
        event: "contract.delivered",
        wa: { params: [reqs.reduce((s, r) => s + r.qtyDelivered, 0), contract.contractNumber, 0], path: `/contracts/${contract.id}` },
      });
    }
    await audit(tx, actor, "delivery.unit", "stock_unit", unit.id, { status: unitRow.status }, {
      status: "DELIVERED",
      contractId: contract.id,
      contractDelivered: done,
    });
    await emit(tx, { type: "contract", ids: [contract.id], branchId: contract.branchId });
    await emit(tx, { type: "stock" });
    const delivered = reqs.reduce((s, r) => s + r.qtyDelivered, 0);
    const required = reqs.reduce((s, r) => s + r.qtyRequired, 0);
    return {
      serial: unit.serial,
      piece: `${unitRow.pieceSku.pieceType.nameAr} ${unitRow.pieceSku.variant.model.nameAr} ${unitRow.pieceSku.variant.finish.nameAr}`,
      delivered,
      required,
      contractDelivered: done,
    };
  });
}
