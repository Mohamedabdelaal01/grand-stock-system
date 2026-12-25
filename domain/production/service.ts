import { z } from "zod";
import type { Tx } from "@/lib/db";
import type { Contract } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, factoryManagers, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { cairoDay, locationName } from "@/domain/notifications/facts";
import type { NotificationInput } from "@/domain/notifications/notify";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { qtySchema, reasonSchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, assertOwnBranch, roleFor } from "@/lib/permissions";
import { assertDivisionAccess, divisionForVariant } from "@/domain/factory/divisions";
import { evaluateCoordination } from "@/domain/factory/coordination";
import { applyPromisedDate } from "@/domain/contracts/promised-date";
import { addDays, cairoToday, dayDate, isoOf } from "@/domain/contracts/dates";
import { getSettings } from "@/domain/core/settings";
import { supplierDivisions } from "@/config/company";
import { expectedFromSupplier, requestSetsById } from "@/domain/factory/supplier-capacity";
import { createUnit, moveUnit, lockUnits } from "@/domain/stock/movements";
import { lockRequirements } from "@/domain/contracts/requirements";
import { afterRelease, closeOffersForRequest } from "./offers";
import type { ReleasedUnit } from "@/domain/reservations/allocate";
import { assertCanCancelProduction, assertReworkFromReceipt, isReceivable, productionMachine } from "./state";
import { linkPhotos, PHOTO_MAX_PER_ITEM } from "./attachments";
import { REJECTION_REASON_AR, REJECTION_REASONS } from "./labels";
import { assertBin, binSchema } from "@/domain/stock/places";

export const productionRequestSchema = z
  .object({
    requestId: requestIdSchema,
    purpose: z.enum(["CONTRACT", "DISPLAY", "STOCK"]),
    contractId: uuidSchema.nullish(),
    variantId: uuidSchema,
    destinationLocationId: uuidSchema.nullish(),
    attachmentId: uuidSchema.nullish(),
    notes: z.string().trim().max(2000).nullish(),
    neededBy: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ غلط" })
      .nullish()
      .or(z.literal("").transform(() => null)),
    urgent: z.boolean().default(false),
    lines: z
      .array(
        z.object({
          pieceSkuId: uuidSchema,
          qty: qtySchema,
          requirementId: uuidSchema.nullish(),
        }),
      )
      .min(1, { message: "اختار قطعة واحدة على الأقل" }),
  })
  .superRefine((v, ctx) => {
    if (v.purpose === "CONTRACT") {
      if (!v.contractId) ctx.addIssue({ code: "custom", path: ["contractId"], message: "اختار العقد" });
      if (!v.attachmentId) ctx.addIssue({ code: "custom", path: ["attachmentId"], message: "ملف المواصفات PDF مطلوب لطلب العقد" });
    }
    if (v.purpose === "STOCK" && !v.destinationLocationId) {
      ctx.addIssue({ code: "custom", path: ["destinationLocationId"], message: "اختار المخزن" });
    }
  });
export type ProductionRequestInput = z.input<typeof productionRequestSchema>;

/**
 * W4–W5 / R4: branch manager creates a production request for his branch.
 * CONTRACT: only the missing pieces (each line ≤ the requirement's current shortage), PDF required.
 */
export async function createProductionRequest(actor: Actor, raw: ProductionRequestInput) {
  assertCan(actor, "production.create", "طلب التصنيع لمدير الفرع بس");
  const input = productionRequestSchema.parse(raw);
  if (!actor.locationId) throw new ForbiddenError("حسابك مش مربوط بفرع");
  const branchId = actor.locationId;

  return idempotent(input.requestId, actor.id, "production.create", async (tx) => {
    const variant = await tx.variant.findUnique({
      where: { id: input.variantId },
      include: { pieces: { where: { isActive: true } }, model: true, finish: true },
    });
    if (!variant || !variant.isActive) throw new DomainError("الموديل ده مش موجود أو موقوف");
    const pieceIds = new Set(variant.pieces.map((p) => p.id));
    for (const l of input.lines) {
      if (!pieceIds.has(l.pieceSkuId)) throw new DomainError("فيه قطعة مش تبع الموديل ده");
    }
    // Merge duplicate lines of the same piece/requirement.
    const merged = new Map<string, { pieceSkuId: string; qty: number; requirementId: string | null }>();
    for (const l of input.lines) {
      const key = `${l.pieceSkuId}:${l.requirementId ?? ""}`;
      const m = merged.get(key);
      if (m) m.qty += l.qty;
      else merged.set(key, { pieceSkuId: l.pieceSkuId, qty: l.qty, requirementId: l.requirementId ?? null });
    }
    const lines = [...merged.values()];

    let destinationId: string;
    let contract: Contract | null = null;
    if (input.purpose === "CONTRACT") {
      await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId!}::uuid FOR UPDATE`;
      contract = await tx.contract.findUnique({ where: { id: input.contractId! } });
      if (!contract) throw new NotFoundError("العقد مش موجود");
      assertOwnBranch(actor, contract.branchId, "العقد ده مش في فرعك");
      if (contract.status !== "OPEN") throw new DomainError("العقد ده مقفول");
      const reqIds = lines.map((l) => l.requirementId).filter((x): x is string => !!x);
      if (reqIds.length !== lines.length) throw new DomainError("كل قطعة في طلب العقد لازم تكون من النواقص بتاعته");
      const status = await lockRequirements(tx, reqIds);
      for (const l of lines) {
        const s = status.get(l.requirementId!);
        if (!s || s.contractId !== contract.id || s.pieceSkuId !== l.pieceSkuId) {
          throw new DomainError("القطعة دي مش من نواقص العقد ده");
        }
        if (l.qty > s.qtyShort) {
          throw new DomainError(
            s.qtyShort === 0 ? "القطعة دي مش ناقصة خلاص" : `الناقص من القطعة دي ${s.qtyShort} بس — مينفعش تطلب أكتر`,
            "OVER_REQUEST",
          );
        }
      }
      const wh = await tx.location.findFirst({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } });
      if (!wh) throw new DomainError("مفيش مخزن متسجل");
      destinationId = wh.id;
    } else {
      if (lines.some((l) => l.requirementId)) throw new DomainError("طلب العرض أو المخزون مش مربوط بعقد");
      if (input.purpose === "DISPLAY") {
        destinationId = branchId;
      } else {
        const wh = await tx.location.findUnique({ where: { id: input.destinationLocationId! } });
        if (!wh || wh.type !== "WAREHOUSE" || !wh.isActive) throw new DomainError("اختار مخزن صحيح");
        destinationId = wh.id;
      }
    }

    if (input.attachmentId) {
      await tx.$queryRaw`SELECT id FROM attachments WHERE id = ${input.attachmentId}::uuid FOR UPDATE`;
      const att = await tx.attachment.findUnique({ where: { id: input.attachmentId } });
      if (!att) throw new DomainError("ملف الـ PDF مش موجود — ارفعه تاني");
      if (att.uploadedBy !== actor.id) throw new ForbiddenError("الملف ده مش انت اللي رافعه");
      if (att.linked) throw new DomainError("الملف ده مربوط بطلب تاني — ارفعه تاني");
      if (att.kind !== "REQUEST_PDF") throw new DomainError("ملف المواصفات لازم يكون PDF");
      await tx.attachment.update({ where: { id: att.id }, data: { linked: true } });
    }

    return insertProductionRequest(tx, actor, {
      branchId,
      purpose: input.purpose,
      contract,
      variant,
      destinationId,
      attachmentId: input.attachmentId ?? null,
      notes: input.notes ?? null,
      neededBy: input.neededBy ?? null,
      urgent: !!input.urgent,
      clientRequestId: input.requestId,
      lines,
      isAuto: false,
    });
  });
}

/**
 * Write one production request, notify the division's factory managers and re-check the
 * contract's coordination. Shared by the manual form and far contracts (owner 2026-12-16).
 */
export async function insertProductionRequest(
  tx: Tx,
  actor: Actor,
  a: {
    branchId: string;
    purpose: "CONTRACT" | "DISPLAY" | "STOCK";
    contract: Contract | null;
    variant: { id: string; model: { nameAr: string }; finish: { nameAr: string } };
    destinationId: string;
    attachmentId: string | null;
    notes: string | null;
    neededBy: string | null;
    urgent: boolean;
    clientRequestId: string;
    lines: { pieceSkuId: string; qty: number; requirementId: string | null }[];
    isAuto: boolean;
  },
) {
  const { branchId, contract, variant, lines } = a;
  const division = await divisionForVariant(tx, variant.id);
  // DECISIONS 118: an upholstery model made by one supplier starts with him picked.
  const supplier = (supplierDivisions as readonly string[]).includes(division.code)
    ? ((await tx.variant.findUnique({ where: { id: variant.id }, select: { model: { select: { defaultSupplier: true } } } }))?.model.defaultSupplier ?? null)
    : null;
  const pr = await tx.productionRequest.create({
    data: {
      code: await codes.production(tx),
      divisionId: division.id,
      branchId,
      requestedBy: actor.id,
      purpose: a.purpose,
      contractId: contract?.id ?? null,
      variantId: variant.id,
      destinationLocationId: a.destinationId,
      attachmentId: a.attachmentId,
      notes: a.notes,
      neededBy: a.neededBy ? new Date(`${a.neededBy}T00:00:00Z`) : null,
      priority: a.urgent ? "URGENT" : "NORMAL",
      clientRequestId: a.clientRequestId,
      isAuto: a.isAuto,
      supplier,
      lines: {
        create: lines.map((l) => ({ pieceSkuId: l.pieceSkuId, qty: l.qty, requirementId: l.requirementId })),
      },
    },
  });
  await audit(tx, actor, "production.create", "production_request", pr.id, null, { ...pr, lines });
  const branch = await tx.location.findUnique({ where: { id: branchId } });
  await notifyUsers(tx, await factoryManagers(tx, division.id), {
    type: "production.new",
    titleAr: `${a.urgent ? "عاجل: " : ""}طلب تصنيع ${pr.code}`,
    bodyAr: `${variant.model.nameAr} ${variant.finish.nameAr} — ${branch?.nameAr ?? ""}${contract ? ` — عقد ${contract.contractNumber}` : a.purpose === "DISPLAY" ? " — للعرض" : " — للمخزون"}`,
    link: `/production/${pr.id}`,
    event: "production.new_request",
    wa: {
      params: [pr.code, branch?.nameAr, `${variant.model.nameAr} ${variant.finish.nameAr}`, a.neededBy ? cairoDay(new Date(`${a.neededBy}T12:00:00Z`)) : "مفيش ميعاد"],
      path: `/production/${pr.id}`,
      urgent: a.urgent,
    },
  });
  await emit(tx, { type: "production", ids: [pr.id], branchId });
  if (contract) {
    await evaluateCoordination(tx, contract.id);
    await emit(tx, { type: "contract", ids: [contract.id], branchId });
  }
  return { id: pr.id, code: pr.code, division: division.nameAr };
}

async function lockRequest(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM production_requests WHERE id = ${id}::uuid FOR UPDATE`;
  const pr = await tx.productionRequest.findUnique({
    where: { id },
    include: { contract: true, variant: { include: { model: true, finish: true } }, lines: true },
  });
  if (!pr) throw new NotFoundError("طلب التصنيع مش موجود");
  return pr;
}

async function notifyRequester(
  tx: Tx,
  pr: Awaited<ReturnType<typeof lockRequest>>,
  titleAr: string,
  bodyAr: string,
  whatsapp?: Pick<NotificationInput, "event" | "wa">,
) {
  const ids = [pr.requestedBy, ...(await branchManagers(tx, pr.branchId))];
  if (pr.contract) ids.push(pr.contract.salesUserId);
  await notifyUsers(tx, ids, { type: "production.update", titleAr, bodyAr, link: `/production/${pr.id}`, ...whatsapp });
}

/**
 * R6: FACTORY_MANAGER moves NEW → IN_PROGRESS → READY. Follow-up 03 C4: starting needs the
 * expected ready date (entered here or already set), so the other division can plan around it.
 */
export async function advanceProduction(
  actor: Actor,
  input: { requestId: string; productionRequestId: string; to: "IN_PROGRESS" | "READY"; expectedReadyDate?: string | null },
) {
  assertCan(actor, "production.advance", "تحديث حالة التصنيع لمدير المصنع بس");
  const expected = input.expectedReadyDate ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ غلط" }).parse(input.expectedReadyDate) : null;
  return idempotent(input.requestId, actor.id, `production.${input.to}`, async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    assertDivisionAccess(actor, pr.divisionId);
    // Owner 2026-12-19 (DECISIONS 104): upholstery is started only by "اتطلب من المورد".
    // Owner 2026-12-21 (DECISIONS 110): its manager then presses "المورد بعته" (READY), and only
    // after that can the warehouse record the arrival.
    const viaSupplier = !!pr.supplierOrderedAt;
    if (viaSupplier && input.to !== "READY") {
      throw new DomainError("الطلب ده اتطلب من المورد خلاص", "SUPPLIER_FLOW");
    }
    if (!viaSupplier && (await isSupplierDivision(tx, pr.divisionId))) {
      throw new DomainError("الانتريهات والركنات بتتطلب من المورد الأول بزرار «اتطلب من المورد»", "SUPPLIER_FLOW");
    }
    productionMachine.assert(pr.status, input.to);
    const now = new Date();
    let expectedReadyDate = pr.expectedReadyDate;
    if (input.to === "IN_PROGRESS") {
      if (expected) {
        if (expected < cairoToday()) throw new DomainError("الميعاد المتوقع لازم يكون النهارده أو بعد كده", "EXPECTED_DATE_PAST");
        expectedReadyDate = dayDate(expected);
      }
      if (!expectedReadyDate) throw new DomainError("اكتب الميعاد المتوقع يجهز فيه قبل ما تبدأ", "EXPECTED_DATE_REQUIRED");
    }
    await tx.productionRequest.update({
      where: { id: pr.id },
      data: input.to === "IN_PROGRESS" ? { status: "IN_PROGRESS", startedAt: now, expectedReadyDate } : { status: "READY", readyAt: now },
    });
    if (input.to === "IN_PROGRESS") await closeOffersForRequest(tx, pr.id);
    await audit(
      tx,
      actor,
      `production.${input.to.toLowerCase()}`,
      "production_request",
      pr.id,
      { status: pr.status, ...(input.to === "IN_PROGRESS" ? { expectedReadyDate: pr.expectedReadyDate ? isoOf(pr.expectedReadyDate) : null } : {}) },
      { status: input.to, ...(input.to === "IN_PROGRESS" ? { expectedReadyDate: isoOf(expectedReadyDate!) } : {}) },
    );
    const label = `${pr.variant.model.nameAr} ${pr.variant.finish.nameAr}${pr.contract ? ` — عقد ${pr.contract.contractNumber}` : ""}`;
    const readyText = viaSupplier ? `المورد بعت طلب ${pr.code} للمخزن` : `طلب ${pr.code} جاهز في المصنع`;
    await notifyRequester(
      tx,
      pr,
      input.to === "IN_PROGRESS" ? `المصنع بدأ في طلب ${pr.code}` : readyText,
      label,
      { event: "production.status_changed", wa: { params: [pr.code, input.to === "IN_PROGRESS" ? "بدأ التصنيع" : viaSupplier ? "المورد بعته للمخزن" : "جاهز للاستلام"], path: `/production/${pr.id}` } },
    );
    if (input.to === "READY") {
      await notifyUsers(tx, await warehouseManagers(tx), {
        type: "production.ready",
        titleAr: viaSupplier ? `المورد (${pr.supplier ?? ""}) بعت طلب ${pr.code} — سجّل الاستلام لما يوصل` : `طلب ${pr.code} جاهز للاستلام`,
        bodyAr: label,
        link: `/production/${pr.id}`,
        event: "production.ready_to_receive",
        wa: { params: [pr.code, await locationName(tx, pr.branchId)], path: `/production/${pr.id}` },
      });
    }
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    if (pr.contractId) {
      await evaluateCoordination(tx, pr.contractId, input.to === "READY" ? { readyDivisionId: pr.divisionId } : {});
      await emit(tx, { type: "contract", ids: [pr.contractId], branchId: pr.branchId });
    }
    return { status: input.to };
  });
}

export const factoryInfoSchema = z.object({
  requestId: requestIdSchema,
  productionRequestId: uuidSchema,
  expectedReadyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("").transform(() => null)),
  factoryNote: z.string().trim().max(1000).nullish(),
});

/** R6: FACTORY_MANAGER sets the expected date and a note at any time. */
export async function setFactoryInfo(actor: Actor, raw: z.input<typeof factoryInfoSchema>) {
  assertCan(actor, "production.advance");
  const input = factoryInfoSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "production.info", async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    assertDivisionAccess(actor, pr.divisionId);
    if (pr.status === "RECEIVED" || pr.status === "CANCELLED") throw new DomainError("الطلب ده مقفول");
    const data = {
      expectedReadyDate: input.expectedReadyDate ? new Date(`${input.expectedReadyDate}T00:00:00Z`) : null,
      factoryNote: input.factoryNote ?? null,
    };
    await tx.productionRequest.update({ where: { id: pr.id }, data });
    await audit(tx, actor, "production.info", "production_request", pr.id, {
      expectedReadyDate: pr.expectedReadyDate,
      factoryNote: pr.factoryNote,
    }, data);
    await notifyRequester(
      tx,
      pr,
      `تحديث من المصنع على طلب ${pr.code}`,
      [input.expectedReadyDate ? `متوقع يجهز ${input.expectedReadyDate}` : null, input.factoryNote].filter(Boolean).join(" — ") || "اتشال الميعاد المتوقع",
      input.expectedReadyDate && input.expectedReadyDate !== pr.expectedReadyDate?.toISOString().slice(0, 10)
        ? { event: "production.expected_date_set", wa: { params: [pr.code, cairoDay(new Date(`${input.expectedReadyDate}T12:00:00Z`))], path: `/production/${pr.id}` } }
        : undefined,
    );
    if (pr.contractId) await evaluateCoordination(tx, pr.contractId);
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    return { ok: true };
  });
}

export const supplierSchema = z.object({
  requestId: requestIdSchema,
  productionRequestId: uuidSchema,
  supplier: z.string().trim().max(40).nullish(),
});

/**
 * Owner 2026-12-19 (DECISIONS 102): the factory sheet's "المورد" column, `supplierDivisions` only
 * (انتريهات وركنات). Whoever moves the
 * request (production.advance) picks who makes it from the settings list; empty clears it.
 * Internal to the factory: nobody is notified.
 */
export async function setProductionSupplier(actor: Actor, raw: z.input<typeof supplierSchema>) {
  assertCan(actor, "production.advance", "اختيار المورد لمدير المصنع بس");
  const input = supplierSchema.parse(raw);
  const supplier = input.supplier || null;
  return idempotent(input.requestId, actor.id, "production.supplier", async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    assertDivisionAccess(actor, pr.divisionId);
    if (pr.status === "CANCELLED") throw new DomainError("الطلب ده ملغي");
    if (!(await isSupplierDivision(tx, pr.divisionId))) {
      throw new DomainError("المورد للانتريهات والركنات بس", "SUPPLIER_DIVISION");
    }
    if (supplier && supplier !== pr.supplier && !(await getSettings(tx)).suppliers.includes(supplier)) {
      throw new DomainError("المورد ده مش في القايمة — الأدمن يزوده من الإعدادات", "UNKNOWN_SUPPLIER");
    }
    if (supplier === pr.supplier) return { supplier };
    await tx.productionRequest.update({ where: { id: pr.id }, data: { supplier } });
    await audit(tx, actor, "production.supplier", "production_request", pr.id, { supplier: pr.supplier }, { supplier });
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    return { supplier };
  });
}

export const supplierDateSchema = z.object({
  requestId: requestIdSchema,
  productionRequestId: uuidSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "اختار الميعاد الجديد" }),
  reason: reasonSchema,
});

/**
 * Owner 2026-12-21 (DECISIONS 112): after following up with the supplier, the upholstery manager
 * moves the customer's delivery date of the request's contract, with a reason. The branch managers
 * and the salesperson are told (they call the customer) and the contract page shows the change with
 * its reason. Upholstery requests on a contract only, still open, in the manager's own division.
 */
export async function changeDateFromSupplier(actor: Actor, raw: z.input<typeof supplierDateSchema>) {
  assertCan(actor, "production.advance", "تغيير الميعاد من هنا لمدير الانتريهات بس");
  const input = supplierDateSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "production.supplier_date", async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    assertDivisionAccess(actor, pr.divisionId);
    if (!(await isSupplierDivision(tx, pr.divisionId))) throw new DomainError("تغيير الميعاد بعد المورد للانتريهات والركنات بس", "SUPPLIER_DIVISION");
    if (!["NEW", "IN_PROGRESS", "READY"].includes(pr.status)) throw new DomainError("الطلب ده مقفول");
    if (!pr.contractId) throw new DomainError("الطلب ده مش على عقد — مفيش ميعاد عميل يتغيّر", "NO_CONTRACT");
    const r = await applyPromisedDate(tx, actor, { contractId: pr.contractId, date: input.date, reason: input.reason }, { by: "SUPPLIER", supplier: pr.supplier });
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    return { ok: true, date: r.date };
  });
}

export const outsideDateSchema = z.object({
  requestId: requestIdSchema,
  itemId: uuidSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "اختار الميعاد الجديد" }),
  reason: reasonSchema,
});

/**
 * Owner 2026-12-22 (gap review): the same for an upholstery «تصنيع» line (DECISIONS 119) the
 * manager follows up with its supplier. The line has no request, so it is named by its own id.
 * `applyPromisedDate` locks the contract (contract first, like every other writer); the line is
 * read without a lock.
 */
export async function changeDateFromOutside(actor: Actor, raw: z.input<typeof outsideDateSchema>) {
  assertCan(actor, "production.advance", "تغيير الميعاد من هنا لمدير الانتريهات بس");
  const input = outsideDateSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "outside.supplier_date", async (tx) => {
    const item = await tx.contractOutsideItem.findUnique({ where: { id: input.itemId } });
    if (!item) throw new NotFoundError("السطر ده مش موجود");
    if (item.kind !== "MADE" || !item.divisionId) throw new DomainError("السطر ده مش تصنيع");
    assertDivisionAccess(actor, item.divisionId);
    if (!(await isSupplierDivision(tx, item.divisionId))) throw new DomainError("تغيير الميعاد بعد المورد للانتريهات والركنات بس", "SUPPLIER_DIVISION");
    if (item.status === "CANCELLED" || item.arrivedAt || item.handedOverAt) throw new DomainError("السطر ده وصل المخزن أو اتلغى");
    const r = await applyPromisedDate(tx, actor, { contractId: item.contractId, date: input.date, reason: input.reason }, { by: "SUPPLIER", supplier: item.supplier });
    await emit(tx, { type: "production" });
    return { ok: true, date: r.date };
  });
}

async function isSupplierDivision(tx: Tx, divisionId: string) {
  const d = await tx.factoryDivision.findUniqueOrThrow({ where: { id: divisionId }, select: { code: true } });
  return (supplierDivisions as readonly string[]).includes(d.code);
}

/**
 * Owner 2026-12-19 (DECISIONS 103): "اتطلب من المورد". An upholstery request with a supplier
 * goes NEW → IN_PROGRESS by this button only; the day is kept, the expected day defaults to
 * today + leadDaysUph, and from then the warehouse receipt moves it (no manual READY).
 */
export async function orderFromSupplier(actor: Actor, input: { requestId: string; productionRequestId: string; supplier?: string | null }) {
  assertCan(actor, "production.advance", "الطلب من المورد لمدير المصنع بس");
  return idempotent(input.requestId, actor.id, "production.supplier_order", async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    assertDivisionAccess(actor, pr.divisionId);
    if (!(await isSupplierDivision(tx, pr.divisionId))) throw new DomainError("الطلب من المورد للانتريهات والركنات بس", "SUPPLIER_DIVISION");
    if (pr.supplierOrderedAt) throw new DomainError("الطلب ده اتطلب من المورد خلاص", "ALREADY_ORDERED");
    productionMachine.assert(pr.status, "IN_PROGRESS");
    // The request page picks the supplier and orders in one step.
    const picked = input.supplier?.trim() || null;
    if (picked && picked !== pr.supplier) {
      if (!(await getSettings(tx)).suppliers.includes(picked)) throw new DomainError("المورد ده مش في القايمة — الأدمن يزوده من الإعدادات", "UNKNOWN_SUPPLIER");
      await audit(tx, actor, "production.supplier", "production_request", pr.id, { supplier: pr.supplier }, { supplier: picked });
      pr.supplier = picked;
    }
    if (!pr.supplier) throw new DomainError("اختار المورد الأول", "SUPPLIER_REQUIRED");
    const now = new Date();
    const today = cairoToday(now);
    let expected = pr.expectedReadyDate && isoOf(pr.expectedReadyDate) >= today
      ? pr.expectedReadyDate
      : dayDate(addDays(today, (await getSettings(tx)).leadDaysUph));
    // DECISIONS 117: a supplier with a weekly limit finishes it after what he already has.
    const bySupplier = await expectedFromSupplier(tx, pr.supplier, await requestSetsById(tx, pr.id), today);
    if (bySupplier && bySupplier > isoOf(expected)) expected = dayDate(bySupplier);
    await tx.productionRequest.update({
      where: { id: pr.id },
      data: { status: "IN_PROGRESS", startedAt: now, supplierOrderedAt: now, expectedReadyDate: expected, supplier: pr.supplier },
    });
    await closeOffersForRequest(tx, pr.id);
    await audit(
      tx,
      actor,
      "production.supplier_order",
      "production_request",
      pr.id,
      { status: pr.status, expectedReadyDate: pr.expectedReadyDate ? isoOf(pr.expectedReadyDate) : null },
      { status: "IN_PROGRESS", supplier: pr.supplier, supplierOrderedAt: now.toISOString(), expectedReadyDate: isoOf(expected) },
    );
    const label = `${pr.variant.model.nameAr} ${pr.variant.finish.nameAr}${pr.contract ? ` — عقد ${pr.contract.contractNumber}` : ""}`;
    await notifyRequester(tx, pr, `المصنع بدأ في طلب ${pr.code}`, label, {
      event: "production.status_changed",
      wa: { params: [pr.code, "بدأ التصنيع"], path: `/production/${pr.id}` },
    });
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    if (pr.contractId) {
      await evaluateCoordination(tx, pr.contractId);
      await emit(tx, { type: "contract", ids: [pr.contractId], branchId: pr.branchId });
    }
    return { status: "IN_PROGRESS" as const, orderedAt: now.toISOString(), expectedReadyDate: isoOf(expected) };
  });
}

/** R6: cancel (BM while NEW, factory while NEW/IN_PROGRESS). Requirements go back to short. */
export async function cancelProduction(
  actor: Actor,
  input: { requestId: string; productionRequestId: string; reason: string },
) {
  assertCan(actor, "production.cancel");
  const reason = reasonSchema.parse(input.reason);
  return idempotent(input.requestId, actor.id, "production.cancel", async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    const as = roleFor(actor, "production.cancel")!;
    if (as === "BRANCH_MANAGER") assertOwnBranch(actor, pr.branchId, "الطلب ده مش من فرعك");
    assertDivisionAccess(actor, pr.divisionId);
    assertCanCancelProduction(as, pr.status);
    await tx.productionRequest.update({
      where: { id: pr.id },
      data: { status: "CANCELLED", cancelReason: reason, cancelledAt: new Date() },
    });
    await closeOffersForRequest(tx, pr.id);
    await audit(tx, actor, "production.cancel", "production_request", pr.id, { status: pr.status }, { status: "CANCELLED", reason });
    if (as === "BRANCH_MANAGER") {
      await notifyUsers(tx, await factoryManagers(tx, pr.divisionId), {
        type: "production.cancelled",
        titleAr: `طلب ${pr.code} اتلغى من الفرع`,
        bodyAr: reason,
        link: `/production/${pr.id}`,
        event: "production.cancelled_by_branch",
        wa: { params: [pr.code, await locationName(tx, pr.branchId), reason], path: `/production/${pr.id}`, hideFromFactory: [pr.contract?.customerName] },
      });
    } else {
      await notifyRequester(tx, pr, `المصنع لغى طلب ${pr.code}`, reason, {
        event: "production.cancelled_by_factory",
        wa: { params: [pr.code, reason], path: `/production/${pr.id}` },
      });
    }
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    if (pr.contractId) {
      await evaluateCoordination(tx, pr.contractId);
      await emit(tx, { type: "contract", ids: [pr.contractId], branchId: pr.branchId });
    }
    return { ok: true };
  });
}

/**
 * R10 side effect of a contract cancel (runs inside the caller's transaction):
 * NEW requests → CANCELLED; IN_PROGRESS/READY → purpose STOCK, contract link cleared.
 */
export async function onContractCancelled(tx: Tx, actor: Actor, contract: Contract, reason: string) {
  const requests = await tx.productionRequest.findMany({
    where: { contractId: contract.id, status: { in: ["NEW", "IN_PROGRESS", "READY"] } },
  });
  let cancelled = 0;
  let converted = 0;
  const wh = await tx.location.findFirst({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } });
  for (const pr of requests) {
    await tx.$queryRaw`SELECT id FROM production_requests WHERE id = ${pr.id}::uuid FOR UPDATE`;
    if (pr.status === "NEW") {
      await tx.productionRequest.update({
        where: { id: pr.id },
        data: { status: "CANCELLED", cancelReason: `العقد اتلغى: ${reason}`, cancelledAt: new Date() },
      });
      await closeOffersForRequest(tx, pr.id);
      cancelled++;
    } else {
      await tx.productionRequest.update({
        where: { id: pr.id },
        data: {
          purpose: "STOCK",
          contractId: null,
          originalContractId: contract.id,
          destinationLocationId: wh?.id ?? pr.destinationLocationId,
        },
      });
      await tx.productionRequestLine.updateMany({ where: { requestId: pr.id }, data: { requirementId: null } });
      converted++;
    }
    await audit(tx, actor, "production.contract_cancelled", "production_request", pr.id, { status: pr.status, purpose: pr.purpose }, {
      status: pr.status === "NEW" ? "CANCELLED" : pr.status,
      purpose: pr.status === "NEW" ? pr.purpose : "STOCK",
    });
    await notifyUsers(tx, await factoryManagers(tx, pr.divisionId), {
      type: "production.contract_cancelled",
      titleAr: pr.status === "NEW" ? `طلب ${pr.code} اتلغى` : `طلب ${pr.code} بقى للمخزون`,
      bodyAr: `عقد ${contract.contractNumber} اتلغى${pr.status === "NEW" ? "" : " — كمّل التصنيع والقطع هتدخل المخزن متاحة"}`,
      link: `/production/${pr.id}`,
      event: "production.cancelled_by_branch",
      wa: {
        params: [pr.code, await locationName(tx, pr.branchId), pr.status === "NEW" ? "العقد اتلغى" : "العقد اتلغى والطلب بقى للمخزون"],
        path: `/production/${pr.id}`,
        hideFromFactory: [contract.customerName],
      },
    });
    await emit(tx, { type: "production", ids: [pr.id] });
  }
  return { productionCancelled: cancelled, productionConvertedToStock: converted };
}

export const receiptSchema = z.object({
  requestId: requestIdSchema,
  productionRequestId: uuidSchema,
  warehouseId: uuidSchema,
  /** DECISIONS 106: the bay the good pieces are put in (optional). */
  bin: binSchema,
  lines: z
    .array(
      z
        .object({
          lineId: uuidSchema,
          /** "سليم ووصل" */
          qty: z.coerce.number().int().min(0).max(500),
          /** "مرفوض" (B1) */
          rejectedQty: z.coerce.number().int().min(0).max(500).default(0),
          reason: z.enum(REJECTION_REASONS as [string, ...string[]]).nullish(),
          note: z.string().trim().max(500).nullish(),
          photoIds: z.array(uuidSchema).max(PHOTO_MAX_PER_ITEM, { message: `أقصى عدد ${PHOTO_MAX_PER_ITEM} صور` }).default([]),
        })
        .superRefine((l, ctx) => {
          if (l.rejectedQty > 0 && !l.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "اختار سبب الرفض" });
          if (l.rejectedQty > 0 && l.reason === "OTHER" && (l.note ?? "").length < 3) {
            ctx.addIssue({ code: "custom", path: ["note"], message: "اكتب السبب" });
          }
          if (l.rejectedQty === 0 && l.photoIds.length) ctx.addIssue({ code: "custom", path: ["photoIds"], message: "الصور للقطع المرفوضة بس" });
        }),
    )
    .min(1),
});

/**
 * W7 / R7: warehouse manager receives a READY request (partial allowed). Units are created
 * with QR labels queued, then: CONTRACT → APPROVED reservation for the SAME contract;
 * DISPLAY → DRAFT transfer to the requesting branch; STOCK → free stock.
 */
export async function receiveProduction(actor: Actor, raw: z.input<typeof receiptSchema>) {
  assertCan(actor, "production.receive", "الاستلام لمدير المخزن بس");
  const input = receiptSchema.parse(raw);
  const total = input.lines.reduce((s, l) => s + l.qty + l.rejectedQty, 0);
  if (total <= 0) throw new DomainError("اكتب الكمية اللي استلمتها");
  if (input.lines.some((l) => l.rejectedQty > 0)) assertCan(actor, "production.reject", "رفض القطع لمدير المخزن بس");
  return idempotent(input.requestId, actor.id, "production.receive", async (tx) => {
    const pr = await lockRequest(tx, input.productionRequestId);
    if (!isReceivable(pr.status)) {
      throw new DomainError(
        pr.supplierOrderedAt
          ? "الطلب ده لسه عند المورد — مدير الانتريهات لازم يدوس «المورد بعته» الأول"
          : "الطلب ده مش جاهز للاستلام",
        "NOT_RECEIVABLE",
      );
    }
    // DECISIONS 110: what the warehouse did not get of an upholstery shipment is still at the
    // supplier: the request goes back to IN_PROGRESS until its manager presses "المورد بعته" again.
    const supplierFlow = !!pr.supplierOrderedAt;
    const wh = await tx.location.findUnique({ where: { id: input.warehouseId } });
    if (!wh || wh.type !== "WAREHOUSE" || !wh.isActive) throw new DomainError("اختار مخزن صحيح");
    const bin = await assertBin(tx, input.bin);
    const receipt = await tx.productionReceipt.create({
      data: { requestId: pr.id, warehouseId: wh.id, receivedBy: actor.id },
    });
    const created: { unitId: string; serial: string; line: (typeof pr.lines)[number] }[] = [];
    const rejected: { id: string; qty: number; reason: string; pieceName: string }[] = [];
    const pieceNames = new Map(
      (await tx.pieceSku.findMany({ where: { id: { in: pr.lines.map((l) => l.pieceSkuId) } }, include: { pieceType: true } })).map((p) => [p.id, p.pieceType.nameAr]),
    );
    for (const rl of input.lines) {
      if (rl.qty === 0 && rl.rejectedQty === 0) continue;
      const line = pr.lines.find((l) => l.id === rl.lineId);
      if (!line) throw new DomainError("سطر مش تبع الطلب ده");
      const remaining = line.qty - line.qtyReceived;
      if (rl.qty + rl.rejectedQty > remaining) {
        throw new DomainError(`السليم والمرفوض مع بعض أكتر من الباقي (${remaining}) في ${pieceNames.get(line.pieceSkuId) ?? "السطر ده"}`, "OVER_RECEIPT");
      }
      if (rl.rejectedQty > 0) {
        const rej = await tx.productionRejection.create({
          data: {
            receiptId: receipt.id,
            requestLineId: line.id,
            qty: rl.rejectedQty,
            reason: rl.reason as (typeof REJECTION_REASONS)[number],
            note: rl.note || null,
            createdBy: actor.id,
          },
        });
        await linkPhotos(tx, actor, rl.photoIds, "REJECTION_PHOTO", "production_rejection", rej.id);
        rejected.push({ id: rej.id, qty: rl.rejectedQty, reason: REJECTION_REASON_AR[rej.reason], pieceName: pieceNames.get(line.pieceSkuId) ?? "" });
      }
      if (rl.qty === 0) continue;
      await tx.productionReceiptLine.create({ data: { receiptId: receipt.id, requestLineId: line.id, qty: rl.qty } });
      await tx.productionRequestLine.update({ where: { id: line.id }, data: { qtyReceived: { increment: rl.qty } } });
      line.qtyReceived += rl.qty;
      for (let i = 0; i < rl.qty; i++) {
        const serial = await codes.unitSerial(tx);
        const u = await createUnit(tx, actor, {
          serial,
          qrToken: crypto.randomUUID(),
          pieceSkuId: line.pieceSkuId,
          locationId: wh.id,
          type: "PRODUCTION_RECEIPT",
          productionRequestId: pr.id,
          bin,
          refType: "production_receipt",
          refId: receipt.id,
          note: pr.code,
        });
        created.push({ unitId: u.id, serial, line });
      }
    }
    const complete = pr.lines.every((l) => l.qtyReceived >= l.qty);
    // B2: rejected pieces are still owed by the factory → back to IN_PROGRESS (the only backward step).
    const rework = !complete && rejected.length > 0;
    const backToFactory = !complete && (rework || supplierFlow);
    if (backToFactory) assertReworkFromReceipt(pr.status);
    const newStatus = complete ? "RECEIVED" : backToFactory ? "IN_PROGRESS" : "READY";
    await tx.productionRequest.update({
      where: { id: pr.id },
      data: complete
        ? { status: "RECEIVED", receivedAt: new Date() }
        : backToFactory
          ? { status: "IN_PROGRESS", readyAt: null, ...(rework ? { reworkCount: { increment: 1 } } : {}) }
          : {},
    });
    if (rework) {
      await audit(tx, actor, "production.rework", "production_request", pr.id, { status: pr.status, reworkCount: pr.reworkCount }, {
        status: "IN_PROGRESS",
        reworkCount: pr.reworkCount + 1,
        receiptId: receipt.id,
        rejections: rejected.map((r) => ({ id: r.id, qty: r.qty, reason: r.reason })),
      });
    }
    if (rejected.length) {
      const model = `${pr.variant.model.nameAr} ${pr.variant.finish.nameAr}`;
      for (const r of rejected) {
        const title = `اترفض ${r.qty} ${r.pieceName} من طلب ${pr.code} — السبب: ${r.reason}`;
        const wa = {
          params: [`${r.qty} ${r.pieceName}`, pr.code, r.reason],
          path: `/production/${pr.id}`,
          hideFromFactory: [pr.contract?.customerName],
        };
        await notifyUsers(tx, await factoryManagers(tx, pr.divisionId), {
          type: "production.rejected",
          titleAr: title,
          bodyAr: `${model} — هيرجع للتصنيع`,
          link: `/production/${pr.id}`,
          event: "production.rejected_at_receipt",
          wa,
        });
        await notifyUsers(tx, [pr.requestedBy, ...(pr.contract ? [pr.contract.salesUserId] : [])], {
          type: "production.rejected",
          titleAr: title,
          bodyAr: `${model} — المصنع هيعمله تاني${pr.contract ? ` — عقد ${pr.contract.contractNumber}` : ""}`,
          link: `/production/${pr.id}`,
          event: "production.rejected_at_receipt",
          wa,
        });
      }
    }

    let reservationId: string | null = null;
    let transferId: string | null = null;
    if (!created.length) {
      // Everything on this receipt was rejected: nothing to reserve, transfer or free.
    } else if (pr.purpose === "CONTRACT" && pr.contract) {
      const res = await tx.reservation.create({
        data: {
          code: await codes.reservation(tx),
          contractId: pr.contract.id,
          branchId: pr.contract.branchId,
          requestedBy: actor.id,
          source: "PRODUCTION_RECEIPT",
          status: "APPROVED",
          decidedBy: actor.id,
          decidedAt: new Date(),
          clientRequestId: input.requestId,
        },
      });
      reservationId = res.id;
      const units = await lockUnits(tx, created.map((c) => c.unitId));
      const extras: ReleasedUnit[] = [];
      for (const u of units) {
        const c = created.find((x) => x.unitId === u.id)!;
        if (!c.line.requirementId) continue;
        // A far contract may already have taken this piece from stock (owner 2026-12-16):
        // what the contract no longer needs stays FREE and replenishes the warehouse.
        if ((await requirementGap(tx, c.line.requirementId)) <= 0) {
          extras.push({ unitId: u.id, pieceSkuId: c.line.pieceSkuId });
          continue;
        }
        await moveUnit(tx, actor, u, "RESERVE", {
          refType: "reservation",
          refId: res.id,
          note: `استلام ${pr.code} — عقد ${pr.contract.contractNumber}`,
        });
        await tx.allocation.create({ data: { reservationId: res.id, requirementId: c.line.requirementId, unitId: u.id } });
      }
      const ids = [pr.contract.salesUserId, ...(await branchManagers(tx, pr.contract.branchId))];
      // D4: the whole contract ready → contract.ready_for_delivery; one part only → an
      // informational "part arrived" (WhatsApp off by default), never "جاهزة للتسليم".
      const whole = await notifyIfReadyForDelivery(tx, pr.contract.id);
      if (!whole) {
        await notifyUsers(tx, ids, {
          type: "contract.part_arrived",
          titleAr: `جزء من عقد ${pr.contract.contractNumber} وصل المخزن ومستني باقي العقد`,
          bodyAr: `${created.length} قطعة من ${pr.variant.model.nameAr} ${pr.variant.finish.nameAr} اتسكّنت على العقد — التسليم لما العقد يكمل كله`,
          link: `/contracts/${pr.contract.id}`,
          event: "contract.part_arrived",
          wa: { params: [pr.contract.contractNumber], path: `/contracts/${pr.contract.id}` },
        });
      }
      await evaluateCoordination(tx, pr.contract.id, complete ? { readyDivisionId: pr.divisionId } : {});
      await emit(tx, { type: "contract", ids: [pr.contract.id], branchId: pr.contract.branchId });
      if (extras.length) await afterRelease(tx, actor, extras);
    } else if (pr.purpose === "DISPLAY") {
      const t = await tx.transfer.create({
        data: {
          code: await codes.transfer(tx),
          fromLocationId: wh.id,
          toLocationId: pr.destinationLocationId,
          reason: "DISPLAY",
          status: "DRAFT",
          productionRequestId: pr.id,
          createdBy: actor.id,
          note: `للعرض — ${pr.code}`,
          items: { create: created.map((c) => ({ unitId: c.unitId })) },
        },
      });
      transferId = t.id;
      await notifyUsers(tx, await branchManagers(tx, pr.branchId), {
        type: "production.received",
        titleAr: `طلب العرض ${pr.code} وصل المخزن`,
        bodyAr: `${created.length} قطعة — اتعمل تحويل ${t.code} لفرعك`,
        link: `/production/${pr.id}`,
        event: "production.received",
        wa: { params: [created.length, pr.code], path: `/production/${pr.id}` },
      });
      await emit(tx, { type: "transfer", ids: [t.id] });
    } else {
      await notifyUsers(tx, [pr.requestedBy], {
        type: "production.received",
        titleAr: `طلب ${pr.code} دخل المخزن`,
        bodyAr: `${created.length} قطعة بقت متاحة في ${wh.nameAr}`,
        link: `/production/${pr.id}`,
        event: "production.received",
        wa: { params: [created.length, pr.code], path: `/production/${pr.id}` },
      });
      await afterRelease(
        tx,
        actor,
        created.map((c) => ({ unitId: c.unitId, pieceSkuId: c.line.pieceSkuId })),
      );
    }
    await audit(tx, actor, "production.receive", "production_request", pr.id, { status: pr.status }, {
      status: newStatus,
      receiptId: receipt.id,
      units: created.map((c) => c.serial),
      rejected: rejected.map((r) => ({ id: r.id, qty: r.qty })),
      reservationId,
      transferId,
    });
    await emit(tx, { type: "production", ids: [pr.id], branchId: pr.branchId });
    if (pr.contractId && rejected.length) await emit(tx, { type: "contract", ids: [pr.contractId], branchId: pr.branchId });
    await emit(tx, { type: "stock" });
    return {
      receiptId: receipt.id,
      units: created.map((c) => ({ id: c.unitId, serial: c.serial })),
      rejected: rejected.reduce((s, r) => s + r.qty, 0),
      status: newStatus,
      complete,
      reservationId,
      transferId,
    };
  });
}

/** Pieces a requirement still needs on top of what is delivered or allocated (held/reserved). */
export async function requirementGap(tx: Tx, requirementId: string): Promise<number> {
  const [r] = await tx.$queryRaw<{ gap: number }[]>`
    SELECT (r.qty_required - r.qty_delivered
            - (SELECT count(*) FROM allocations a WHERE a.requirement_id = r.id AND a.is_active))::int AS gap
    FROM contract_requirements r WHERE r.id = ${requirementId}::uuid`;
  return r?.gap ?? 0;
}
