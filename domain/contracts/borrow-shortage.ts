import { z } from "zod";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { getSettings } from "@/domain/core/settings";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, assertOwnBranch } from "@/lib/permissions";
import { lockRequirements } from "./requirements";
import { isDeferred } from "./far";
import { createBorrowReservation, holdBorrowedUnits, lockDisplayPieces, notifyBorrowRequested } from "@/domain/reservations/borrow";
import { CUSTOM_MADE_MESSAGE, isCustomPiece } from "@/domain/reservations/allocate";

export const borrowShortageSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  fromLocationId: uuidSchema,
  /** The short pieces to take from that showroom (one piece, or every short piece of a model). */
  requirementIds: z.array(uuidSchema).min(1).max(50),
});

/**
 * DECISIONS 93, on the contract page: the branch's manager takes short pieces from another
 * showroom's display. They are HELD under a DISPLAY_BORROW reservation that the CEO decides;
 * whatever that showroom no longer has stays short.
 */
export async function borrowShortageFromDisplay(actor: Actor, raw: z.input<typeof borrowShortageSchema>) {
  assertCan(actor, "shortage.fillFromStock", "التسكين من المعارض لمدير الفرع بس");
  const input = borrowShortageSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "shortage.borrow", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const contract = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!contract) throw new NotFoundError("العقد مش موجود");
    assertOwnBranch(actor, contract.branchId, "العقد ده مش في فرعك");
    if (contract.status !== "OPEN") throw new DomainError("العقد ده مقفول");
    if (isDeferred(contract)) throw new DomainError("العقد ده تسليمه بعيد — مش بيمسك حاجة دلوقتي", "BORROW_FAR");
    if (input.fromLocationId === contract.branchId) throw new DomainError("ده معرض فرعك — استخدم \"من معروض فرعك\"");
    const from = await tx.location.findUnique({ where: { id: input.fromLocationId } });
    if (!from || from.type !== "BRANCH" || !from.isActive) throw new DomainError("اختار فرع صحيح");

    const ids = [...new Set(input.requirementIds)];
    const statuses = await lockRequirements(tx, ids);
    const settings = await getSettings(tx);
    let reservation: { id: string } | null = null;
    const taken: { serial: string; requirementId: string }[] = [];
    const what: string[] = [];
    let stillShort = 0;
    for (const id of ids) {
      const st = statuses.get(id);
      if (!st || st.contractId !== contract.id) throw new NotFoundError("القطعة دي مش في العقد ده");
      if (st.qtyShort <= 0) continue;
      if (await isCustomPiece(tx, st.pieceSkuId)) throw new DomainError(CUSTOM_MADE_MESSAGE, "CUSTOM_MADE");
      const units = await lockDisplayPieces(tx, st.pieceSkuId, st.qtyShort, from.id);
      stillShort += st.qtyShort - units.length;
      if (!units.length) continue;
      reservation ??= await createBorrowReservation(tx, {
        contractId: contract.id,
        branchId: contract.branchId,
        requestedBy: actor.id,
        fromLocationId: from.id,
        holdHours: settings.approvalHoldHours,
      });
      await holdBorrowedUnits(tx, actor, reservation.id, units, id, contract.contractNumber, from.nameAr);
      taken.push(...units.map((u) => ({ serial: u.serial, requirementId: id })));
      const sku = await tx.pieceSku.findUniqueOrThrow({
        where: { id: st.pieceSkuId },
        select: { pieceType: { select: { nameAr: true } }, variant: { select: { model: { select: { nameAr: true } }, finish: { select: { nameAr: true } } } } },
      });
      what.push(`${sku.pieceType.nameAr} ${sku.variant.model.nameAr} ${sku.variant.finish.nameAr}${units.length > 1 ? ` × ${units.length}` : ""}`);
    }
    if (!reservation) throw new DomainError(`القطع دي مبقتش معروضة في ${from.nameAr} أو مش ناقصة خلاص`, "BORROW_GONE", 409);

    const branch = await tx.location.findUniqueOrThrow({ where: { id: contract.branchId } });
    await notifyBorrowRequested(tx, {
      fromLocationId: from.id,
      fromName: from.nameAr,
      branchName: branch.nameAr,
      contractNumber: contract.contractNumber,
      models: what.join("، "),
      holdHours: settings.approvalHoldHours,
    });
    await audit(tx, actor, "shortage.borrow", "contract", contract.id, null, {
      reservationId: reservation.id,
      fromLocationId: from.id,
      units: taken.map((t) => t.serial),
      stillShort,
    });
    await emit(tx, { type: "reservation", ids: [contract.id], branchId: contract.branchId });
    await emit(tx, { type: "stock" });
    return { held: taken.length, stillShort, reservationId: reservation.id, from: from.nameAr };
  });
}
