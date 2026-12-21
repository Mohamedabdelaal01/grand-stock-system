/**
 * Owner 2026-12-21 (DECISIONS 114): after-sales maintenance at the customer's home. The piece stays
 * with the customer (a piece that comes back is a return). The salesperson, the branch manager or
 * the warehouse records it from a contract with delivered pieces; the branch manager or the
 * warehouse manager decides who goes and when, then closes it with a note. A manufacturing
 * defect tells the factory (model and piece only, never the customer).
 */
import { z } from "zod";
import type { Tx } from "@/lib/db";
import type { MaintenanceStatus } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { idempotent } from "@/domain/core/idempotency";
import { machine } from "@/domain/core/machine";
import { branchManagers, factoryManagers, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { actsAs, assertCan, roleFor } from "@/lib/permissions";
import { linkPhotos, PHOTO_MAX_PER_ITEM } from "@/domain/production/attachments";
import { cairoToday, dayDate, weekdayLabel } from "@/domain/contracts/dates";
import { locationName } from "@/domain/notifications/facts";
import { MAINTENANCE_REASONS, MAINTENANCE_REASON_AR } from "./labels";

export const maintenanceMachine = machine<MaintenanceStatus>(
  "طلب الصيانة",
  { OPEN: ["SCHEDULED", "DONE", "CANCELLED"], SCHEDULED: ["SCHEDULED", "DONE", "CANCELLED"], DONE: [], CANCELLED: [] },
  { OPEN: "مستني ميعاد", SCHEDULED: "اتحدد ميعاد", DONE: "خلصت", CANCELLED: "اتلغت" },
);

const day = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "اختار اليوم" });

export const recordMaintenanceSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  reason: z.enum(MAINTENANCE_REASONS as [string, ...string[]], { message: "اختار نوع المشكلة" }),
  problem: z.string().trim().min(3, { message: "اكتب المشكلة (3 حروف على الأقل)" }).max(1000),
  items: z
    .array(z.object({ requirementId: uuidSchema, qty: z.coerce.number().int().min(1).max(50) }))
    .min(1, { message: "اختار القطعة اللي فيها المشكلة" })
    .max(40),
  photoIds: z.array(uuidSchema).max(PHOTO_MAX_PER_ITEM, { message: `أقصى عدد ${PHOTO_MAX_PER_ITEM} صور` }).default([]),
});

/** Who may record on this contract: its salesperson, its branch's manager, or the warehouse. */
function assertMayRecord(actor: Actor, contract: { branchId: string; salesUserId: string }) {
  const as = roleFor(actor, "maintenance.record");
  if (as === "WAREHOUSE_MANAGER") return;
  if (as === "BRANCH_MANAGER" && actor.locationId === contract.branchId) return;
  if (as === "SALES" && contract.salesUserId === actor.id) return;
  throw new ForbiddenError("العقد ده مش من صلاحيتك");
}

/** Who may schedule / close / cancel: the contract branch's manager or the warehouse manager. */
function assertMayManage(actor: Actor, m: { branchId: string }) {
  assertCan(actor, "maintenance.manage", "تحديد الصيانة لمدير الفرع أو مدير المخزن");
  if (actsAs(actor, "maintenance.manage", "WAREHOUSE_MANAGER")) return;
  if (actor.locationId !== m.branchId) throw new ForbiddenError("طلب الصيانة ده مش في فرعك");
}

export async function recordMaintenance(actor: Actor, raw: z.input<typeof recordMaintenanceSchema>) {
  assertCan(actor, "maintenance.record", "تسجيل الصيانة للسيلز ومدير الفرع ومدير المخزن");
  const input = recordMaintenanceSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "maintenance.record", async (tx) => {
    const c = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!c) throw new NotFoundError("العقد مش موجود");
    assertMayRecord(actor, c);
    if (c.status === "CANCELLED") throw new DomainError("العقد ده ملغي");
    const reqs = await tx.contractRequirement.findMany({
      where: { contractId: c.id, id: { in: input.items.map((i) => i.requirementId) } },
      include: { pieceSku: { include: { pieceType: true, variant: { include: { model: { include: { category: true } }, finish: true } } } } },
    });
    const merged = new Map<string, number>();
    for (const i of input.items) merged.set(i.requirementId, (merged.get(i.requirementId) ?? 0) + i.qty);
    for (const [id, qty] of merged) {
      const r = reqs.find((x) => x.id === id);
      if (!r) throw new DomainError("القطعة دي مش في العقد ده", "BAD_REQUIREMENT");
      if (r.qtyDelivered < 1) throw new DomainError(`${r.pieceSku.pieceType.nameAr} لسه ما اتسلّمتش للعميل`, "NOT_DELIVERED");
      if (qty > r.qtyDelivered) throw new DomainError(`${r.pieceSku.pieceType.nameAr}: العميل استلم ${r.qtyDelivered} بس`, "TOO_MANY");
    }
    const m = await tx.maintenanceRequest.create({
      data: {
        code: await codes.maintenance(tx),
        contractId: c.id,
        branchId: c.branchId,
        createdBy: actor.realId ?? actor.id,
        reason: input.reason as never,
        problem: input.problem,
        clientRequestId: input.requestId,
        items: { create: [...merged].map(([requirementId, qty]) => ({ requirementId, qty })) },
      },
    });
    await linkPhotos(tx, actor, input.photoIds, "MAINTENANCE_PHOTO", "maintenance_request", m.id);
    await audit(tx, actor, "maintenance.record", "maintenance_request", m.id, null, {
      code: m.code,
      contractId: c.id,
      reason: input.reason,
      problem: input.problem,
      items: [...merged].map(([requirementId, qty]) => ({ requirementId, qty })),
      photos: input.photoIds.length,
    });
    const pieces = [...merged].map(([id, qty]) => {
      const r = reqs.find((x) => x.id === id)!;
      return `${r.pieceSku.pieceType.nameAr} ${r.pieceSku.variant.model.nameAr} ${r.pieceSku.variant.finish.nameAr}${qty > 1 ? ` × ${qty}` : ""}`;
    });
    const branch = await locationName(tx, c.branchId);
    const others = (ids: string[]) => ids.filter((id) => id !== actor.id && id !== actor.realId);
    await notifyUsers(tx, others([c.salesUserId, ...(await branchManagers(tx, c.branchId)), ...(await warehouseManagers(tx))]), {
      type: "maintenance.new",
      titleAr: `طلب صيانة ${m.code} — عقد ${c.contractNumber}`,
      bodyAr: `${branch}: ${pieces.join("، ")} — ${MAINTENANCE_REASON_AR[input.reason as keyof typeof MAINTENANCE_REASON_AR]}: ${input.problem}`,
      link: `/maintenance/${m.id}`,
    });
    if (input.reason === "MANUFACTURING_DEFECT") {
      const divisions = [...new Set(reqs.map((r) => r.pieceSku.variant.model.category.divisionId).filter((x): x is string => !!x))];
      // The factory learns the piece and the problem, never the customer or the contract.
      await notifyUsers(tx, await factoryManagers(tx, divisions), {
        type: "maintenance.defect",
        titleAr: `عيب تصنيع عند عميل: ${pieces.join("، ")}`,
        bodyAr: input.problem,
        link: "/notifications",
      });
    }
    return { id: m.id, code: m.code };
  });
}

export const scheduleMaintenanceSchema = z.object({
  requestId: requestIdSchema,
  maintenanceId: uuidSchema,
  technician: z.string().trim().min(2, { message: "اكتب مين هيروح" }).max(60),
  visitDate: day,
});

async function lockMaintenance(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM maintenance_requests WHERE id = ${id}::uuid FOR UPDATE`;
  const m = await tx.maintenanceRequest.findUnique({ where: { id }, include: { contract: true } });
  if (!m) throw new NotFoundError("طلب الصيانة مش موجود");
  return m;
}

/** Who goes and when (again to move it). The salesperson and the branch are told. */
export async function scheduleMaintenance(actor: Actor, raw: z.input<typeof scheduleMaintenanceSchema>) {
  const input = scheduleMaintenanceSchema.parse(raw);
  if (input.visitDate < cairoToday()) throw new DomainError("الميعاد لازم يكون النهارده أو بعد كده", "DATE_PAST");
  return idempotent(input.requestId, actor.id, "maintenance.schedule", async (tx) => {
    const m = await lockMaintenance(tx, input.maintenanceId);
    assertMayManage(actor, m);
    maintenanceMachine.assert(m.status, "SCHEDULED");
    const before = { status: m.status, technician: m.technician, visitDate: m.visitDate };
    await tx.maintenanceRequest.update({
      where: { id: m.id },
      data: { status: "SCHEDULED", technician: input.technician, visitDate: dayDate(input.visitDate), scheduledBy: actor.realId ?? actor.id, scheduledAt: new Date() },
    });
    await audit(tx, actor, "maintenance.schedule", "maintenance_request", m.id, before, { status: "SCHEDULED", technician: input.technician, visitDate: input.visitDate });
    const ids = [m.contract.salesUserId, ...(await branchManagers(tx, m.branchId))].filter((id) => id !== actor.id && id !== actor.realId);
    await notifyUsers(tx, ids, {
      type: "maintenance.scheduled",
      titleAr: `صيانة عقد ${m.contract.contractNumber}: ${input.technician} ${weekdayLabel(input.visitDate)}`,
      bodyAr: `${m.code} — كلّم العميل يكون موجود`,
      link: `/maintenance/${m.id}`,
    });
    return { ok: true };
  });
}

export const closeMaintenanceSchema = z.object({
  requestId: requestIdSchema,
  maintenanceId: uuidSchema,
  note: z.string().trim().min(3, { message: "اكتب اتعمل إيه (3 حروف على الأقل)" }).max(1000),
});

/** «خلصت»: closed with what was done. */
export async function completeMaintenance(actor: Actor, raw: z.input<typeof closeMaintenanceSchema>) {
  const input = closeMaintenanceSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "maintenance.done", async (tx) => {
    const m = await lockMaintenance(tx, input.maintenanceId);
    assertMayManage(actor, m);
    maintenanceMachine.assert(m.status, "DONE");
    await tx.maintenanceRequest.update({ where: { id: m.id }, data: { status: "DONE", doneBy: actor.realId ?? actor.id, doneAt: new Date(), doneNote: input.note } });
    await audit(tx, actor, "maintenance.done", "maintenance_request", m.id, { status: m.status }, { status: "DONE", note: input.note });
    const ids = [m.contract.salesUserId, ...(await branchManagers(tx, m.branchId))].filter((id) => id !== actor.id && id !== actor.realId);
    await notifyUsers(tx, ids, {
      type: "maintenance.done",
      titleAr: `صيانة عقد ${m.contract.contractNumber} خلصت`,
      bodyAr: `${m.code} — ${input.note}`,
      link: `/maintenance/${m.id}`,
    });
    return { ok: true };
  });
}

/** Cancelled with a reason (the customer fixed it himself, a return instead…). */
export async function cancelMaintenance(actor: Actor, raw: z.input<typeof closeMaintenanceSchema>) {
  const input = closeMaintenanceSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "maintenance.cancel", async (tx) => {
    const m = await lockMaintenance(tx, input.maintenanceId);
    assertMayManage(actor, m);
    maintenanceMachine.assert(m.status, "CANCELLED");
    await tx.maintenanceRequest.update({ where: { id: m.id }, data: { status: "CANCELLED", cancelledBy: actor.realId ?? actor.id, cancelledAt: new Date(), cancelReason: input.note } });
    await audit(tx, actor, "maintenance.cancel", "maintenance_request", m.id, { status: m.status }, { status: "CANCELLED", reason: input.note });
    const ids = [m.contract.salesUserId, ...(await branchManagers(tx, m.branchId))].filter((id) => id !== actor.id && id !== actor.realId);
    await notifyUsers(tx, ids, {
      type: "maintenance.cancelled",
      titleAr: `طلب صيانة ${m.code} اتلغى`,
      bodyAr: `عقد ${m.contract.contractNumber} — ${input.note}`,
      link: `/maintenance/${m.id}`,
    });
    return { ok: true };
  });
}
