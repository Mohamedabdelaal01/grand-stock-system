import { z } from "zod";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { assertDivisionAccess } from "@/domain/factory/divisions";
import { queueOrder } from "@/domain/factory/capacity";

export const moveSchema = z.object({
  requestId: requestIdSchema,
  productionRequestId: uuidSchema,
  to: z.enum(["UP", "TOP"]),
});

/** Move `id` one place up, or to the top, of `ids` (pure; unit-tested). */
export function moveInList(ids: string[], id: string, to: "UP" | "TOP"): string[] {
  const i = ids.indexOf(id);
  if (i <= 0) return ids;
  const out = ids.filter((x) => x !== id);
  out.splice(to === "TOP" ? 0 : i - 1, 0, id);
  return out;
}

/**
 * Owner 2026-12-18: the factory (or the CEO) puts a waiting request before others, for example a
 * customer's contract before a showroom restock. Only NEW requests move, and only among requests
 * of the same priority (urgent ones always come first). The whole group is renumbered so the
 * order is exact; requests made later join the end.
 */
export async function moveInQueue(actor: Actor, raw: z.input<typeof moveSchema>) {
  assertCan(actor, "production.reorder", "ترتيب طابور المصنع لمدير المصنع أو مدير الشركة");
  const input = moveSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "production.reorder", async (tx) => {
    const pr = await tx.productionRequest.findUnique({ where: { id: input.productionRequestId } });
    if (!pr) throw new NotFoundError("طلب التصنيع مش موجود");
    assertDivisionAccess(actor, pr.divisionId);
    // Lock the division's waiting requests (same order every time, so no deadlocks).
    await tx.$queryRaw`SELECT id FROM production_requests WHERE division_id = ${pr.divisionId}::uuid AND status = 'NEW' ORDER BY id FOR UPDATE`;
    const fresh = await tx.productionRequest.findUnique({ where: { id: pr.id } });
    if (!fresh || fresh.status !== "NEW") throw new DomainError("الطلب ده بدأ أو خلص — الترتيب للطلبات اللي لسه مستنية بس");
    const group = queueOrder(
      await tx.productionRequest.findMany({
        where: { divisionId: pr.divisionId, status: "NEW", priority: fresh.priority },
        select: { id: true, status: true, priority: true, queuePos: true, createdAt: true, startedAt: true, code: true },
      }),
    );
    const before = group.map((g) => g.id);
    const at = before.indexOf(pr.id);
    if (at === 0) {
      throw new DomainError(fresh.priority === "URGENT" ? "الطلب ده أول واحد في الطابور خلاص" : "الطلب ده أول طلب عادي — الطلبات العاجلة بس اللي قبله");
    }
    const after = moveInList(before, pr.id, input.to);
    for (const [i, id] of after.entries()) {
      const pos = (i + 1) * 1000;
      const row = group.find((g) => g.id === id)!;
      if (row.queuePos !== pos) await tx.productionRequest.update({ where: { id }, data: { queuePos: pos } });
    }
    await audit(tx, actor, "production.reorder", "production_request", pr.id, { place: at + 1 }, { place: after.indexOf(pr.id) + 1, to: input.to });
    await emit(tx, { type: "production", ids: after, branchId: pr.branchId });
    return { place: after.indexOf(pr.id) + 1 };
  });
}
