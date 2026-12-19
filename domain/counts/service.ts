import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import type { VarianceKind } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, notifyUsers, usersByRole } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { createUnit } from "@/domain/stock/movements";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, roleFor } from "@/lib/permissions";
import { lockUnit, moveUnit } from "@/domain/stock/movements";
import { releaseAllocation } from "@/domain/reservations/allocate";
import { afterRelease } from "@/domain/production/offers";
import { parseScan } from "@/domain/contracts/delivery";
import { countMachine } from "./state";

export const createCountSchema = z.object({
  requestId: requestIdSchema,
  locationId: uuidSchema,
  categoryId: uuidSchema.nullish(),
  assignedTo: uuidSchema.nullish(),
  isBlind: z.boolean().default(true),
});

/**
 * R12: WAREHOUSE_MANAGER opens a (blind by default) count session. Owner 2026-12-19: the
 * warehouse only; the showrooms (all display) are not the warehouse manager's to count.
 */
export async function createCountSession(actor: Actor, raw: z.input<typeof createCountSchema>) {
  assertCan(actor, "count.manage", "فتح الجرد لمدير المخزن");
  const input = createCountSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "count.create", async (tx) => {
    const loc = await tx.location.findUnique({ where: { id: input.locationId } });
    if (!loc || !loc.isActive) throw new DomainError("اختار مكان صحيح");
    if (loc.type !== "WAREHOUSE") throw new DomainError("الجرد للمخزن بس، المعارض مش بتتجرد من هنا");
    if (input.assignedTo) {
      const u = await tx.user.findUnique({ where: { id: input.assignedTo } });
      if (!u || !u.isActive || !["COUNTER", "WAREHOUSE_MANAGER"].includes(u.role)) throw new DomainError("اختار عدّاد صحيح");
    }
    // DECISIONS 105: without QR labels the counter types how many of each piece instead of scanning.
    const mode = (await getSettings(tx)).labelsEnabled ? "SCAN" : "QUANTITY";
    const s = await tx.countSession.create({
      data: {
        mode,
        code: await codes.count(tx),
        locationId: loc.id,
        scope: input.categoryId ? "CATEGORY" : "FULL",
        scopeRef: input.categoryId ?? null,
        isBlind: input.isBlind,
        assignedTo: input.assignedTo ?? null,
        createdBy: actor.id,
      },
    });
    await audit(tx, actor, "count.create", "count_session", s.id, null, s);
    if (input.assignedTo) {
      await notifyUsers(tx, [input.assignedTo], {
        type: "count.assigned",
        titleAr: `جرد جديد ${s.code}`,
        bodyAr: `${loc.nameAr} — افتح الجلسة وابدأ ${mode === "SCAN" ? "امسح" : "عدّ"}`,
        link: `/counts/${s.id}`,
        event: "count.session_assigned",
        wa: {
          params: [
            loc.nameAr,
            input.categoryId ? ((await tx.category.findUnique({ where: { id: input.categoryId }, select: { nameAr: true } }))?.nameAr ?? "-") : "كل الأقسام",
          ],
          path: `/counts/${s.id}`,
        },
      });
    }
    await emit(tx, { type: "count", ids: [s.id] });
    return { id: s.id, code: s.code };
  });
}

function assertCounter(actor: Actor, s: { assignedTo: string | null }) {
  const as = roleFor(actor, "count.scan");
  if (as === "WAREHOUSE_MANAGER") return;
  if (as === "COUNTER" && s.assignedTo === actor.id) return;
  throw new ForbiddenError("الجلسة دي مش متعيّنة ليك");
}

async function lockSession(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM count_sessions WHERE id = ${id}::uuid FOR UPDATE`;
  const s = await tx.countSession.findUnique({ where: { id }, include: { location: true } });
  if (!s) throw new NotFoundError("جلسة الجرد مش موجودة");
  return s;
}

export async function scanCount(actor: Actor, input: { requestId: string; sessionId: string; scan: string }) {
  assertCan(actor, "count.scan");
  return idempotent(input.requestId, actor.id, "count.scan", async (tx) => {
    const s = await lockSession(tx, input.sessionId);
    assertCounter(actor, s);
    if (s.status !== "OPEN") throw new DomainError("الجلسة دي اتقفلت");
    if (s.mode !== "SCAN") throw new DomainError("الجرد ده بالعدد، اكتب عدد كل قطعة");
    const q = parseScan(input.scan);
    const unit = await tx.stockUnit.findFirst({
      where: q.token ? { qrToken: q.token } : { serial: q.serial },
      include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
    });
    const serial = unit?.serial ?? (q.serial ?? input.scan.trim());
    if (unit) {
      const dup = await tx.countEntry.findFirst({ where: { sessionId: s.id, unitId: unit.id, voided: false } });
      if (dup) throw new DomainError(`القطعة ${unit.serial} اتمسحت قبل كده`, "DUPLICATE_SCAN");
    }
    const e = await tx.countEntry.create({
      data: { sessionId: s.id, scannedSerial: serial, unitId: unit?.id ?? null, countedBy: actor.id },
    });
    const total = await tx.countEntry.count({ where: { sessionId: s.id, voided: false } });
    await emit(tx, { type: "count", ids: [s.id] });
    return {
      entryId: e.id,
      serial,
      known: !!unit,
      label: unit
        ? `${unit.pieceSku.pieceType.nameAr} ${unit.pieceSku.variant.model.nameAr} ${unit.pieceSku.variant.finish.nameAr}`
        : "كود مش متسجل",
      total,
    };
  });
}

export const countQuantitySchema = z.object({
  requestId: requestIdSchema,
  sessionId: uuidSchema,
  pieceSkuId: uuidSchema,
  quantity: z.coerce.number({ message: "اكتب رقم" }).int({ message: "العدد لازم يكون رقم صحيح" }).min(0, { message: "العدد مينفعش يبقى بالسالب" }).max(10_000, { message: "رقم كبير أوي" }),
});

/**
 * DECISIONS 105: a quantity count stores one number per piece (كومودينو أورا: 3). The counter
 * can correct it as often as needed while the session is OPEN; the last number counts.
 */
export async function setCountQuantity(actor: Actor, raw: z.input<typeof countQuantitySchema>) {
  assertCan(actor, "count.scan");
  const input = countQuantitySchema.parse(raw);
  return idempotent(input.requestId, actor.id, "count.quantity", async (tx) => {
    const s = await lockSession(tx, input.sessionId);
    assertCounter(actor, s);
    if (s.status !== "OPEN") throw new DomainError("الجلسة دي اتقفلت");
    if (s.mode !== "QUANTITY") throw new DomainError("الجرد ده بالمسح");
    const sku = await tx.pieceSku.findUnique({ where: { id: input.pieceSkuId }, include: { variant: { include: { model: true } } } });
    if (!sku) throw new DomainError("القطعة دي مش في الكتالوج");
    if (s.scope === "CATEGORY" && s.scopeRef && sku.variant.model.categoryId !== s.scopeRef) throw new DomainError("القطعة دي مش من القسم اللي بيتجرد");
    const before = await tx.countQuantity.findUnique({ where: { sessionId_pieceSkuId: { sessionId: s.id, pieceSkuId: sku.id } } });
    const row = await tx.countQuantity.upsert({
      where: { sessionId_pieceSkuId: { sessionId: s.id, pieceSkuId: sku.id } },
      create: { sessionId: s.id, pieceSkuId: sku.id, quantity: input.quantity, countedBy: actor.id },
      update: { quantity: input.quantity, countedBy: actor.id },
    });
    await audit(tx, actor, "count.quantity", "count_quantity", row.id, before ? { quantity: before.quantity } : null, { pieceSkuId: sku.id, quantity: input.quantity });
    const total = await tx.countQuantity.aggregate({ where: { sessionId: s.id }, _sum: { quantity: true } });
    await emit(tx, { type: "count", ids: [s.id] });
    return { quantity: row.quantity, total: total._sum.quantity ?? 0 };
  });
}

export async function undoCountEntry(actor: Actor, input: { requestId: string; entryId: string }) {
  assertCan(actor, "count.scan");
  return idempotent(input.requestId, actor.id, "count.undo", async (tx) => {
    const e = await tx.countEntry.findUnique({ where: { id: input.entryId } });
    if (!e) throw new NotFoundError();
    const s = await lockSession(tx, e.sessionId);
    assertCounter(actor, s);
    if (s.status !== "OPEN") throw new DomainError("الجلسة دي اتقفلت");
    await tx.countEntry.update({ where: { id: e.id }, data: { voided: true } });
    await audit(tx, actor, "count.undo", "count_entry", e.id, { voided: false }, { voided: true });
    return { ok: true };
  });
}

/** Units the session is expected to find (its location and scope). */
async function expectedUnits(tx: Tx, s: { locationId: string; scope: string; scopeRef: string | null }) {
  return tx.stockUnit.findMany({
    where: {
      locationId: s.locationId,
      status: { in: ["IN_STOCK", "ON_DISPLAY", "DAMAGED"] },
      ...(s.scope === "CATEGORY" && s.scopeRef ? { pieceSku: { variant: { model: { categoryId: s.scopeRef } } } } : {}),
    },
    select: { id: true, serial: true, status: true, locationId: true, pieceSkuId: true, commitment: true, createdAt: true },
  });
}

type QtyVariance = { unitId: string | null; pieceSkuId: string; kind: VarianceKind };

/**
 * Pure variance computation for a quantity count (unit-tested). Per piece: fewer counted than
 * recorded → that many MISSING units, free ones first (a piece on a contract is the last to be
 * called lost); more counted → bring back LOST units of that piece first (UNEXPECTED), the rest are
 * EXTRA (approval adds them as new units). A piece nobody typed counts as 0.
 */
export function computeQuantityVariances(
  expected: { id: string; pieceSkuId: string; commitment: string; createdAt: Date }[],
  counted: Map<string, number>,
  lost: { id: string; pieceSkuId: string }[],
): QtyVariance[] {
  const bySku = new Map<string, typeof expected>();
  for (const u of expected) bySku.set(u.pieceSkuId, [...(bySku.get(u.pieceSkuId) ?? []), u]);
  const skus = [...new Set([...bySku.keys(), ...counted.keys()])].sort();
  const out: QtyVariance[] = [];
  for (const sku of skus) {
    const have = bySku.get(sku) ?? [];
    const n = counted.get(sku) ?? 0;
    if (n < have.length) {
      const order = [...have].sort((a, b) => Number(a.commitment !== "FREE") - Number(b.commitment !== "FREE") || b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
      for (const u of order.slice(0, have.length - n)) out.push({ unitId: u.id, pieceSkuId: sku, kind: "MISSING" });
    } else if (n > have.length) {
      let extra = n - have.length;
      for (const u of lost.filter((l) => l.pieceSkuId === sku)) {
        if (!extra) break;
        out.push({ unitId: u.id, pieceSkuId: sku, kind: "UNEXPECTED" });
        extra--;
      }
      for (; extra > 0; extra--) out.push({ unitId: null, pieceSkuId: sku, kind: "EXTRA" });
    }
  }
  return out;
}

/** Pure variance computation (unit-tested). */
export function computeVariances(
  expected: { id: string }[],
  scanned: { unitId: string | null; serial: string; unit?: { locationId: string; status: string } | null }[],
  locationId: string,
): { unitId: string | null; serial: string | null; kind: VarianceKind }[] {
  const expectedIds = new Set(expected.map((u) => u.id));
  const seen = new Set<string>();
  const out: { unitId: string | null; serial: string | null; kind: VarianceKind }[] = [];
  for (const e of scanned) {
    if (!e.unitId) {
      out.push({ unitId: null, serial: e.serial, kind: "UNKNOWN_LABEL" });
      continue;
    }
    if (seen.has(e.unitId)) continue;
    seen.add(e.unitId);
    if (expectedIds.has(e.unitId)) continue;
    if (e.unit && e.unit.locationId !== locationId) out.push({ unitId: e.unitId, serial: e.serial, kind: "WRONG_LOCATION" });
    else out.push({ unitId: e.unitId, serial: e.serial, kind: "UNEXPECTED" });
  }
  for (const u of expected) if (!seen.has(u.id)) out.push({ unitId: u.id, serial: null, kind: "MISSING" });
  return out;
}

export async function submitCount(actor: Actor, input: { requestId: string; sessionId: string }) {
  assertCan(actor, "count.scan");
  return idempotent(input.requestId, actor.id, "count.submit", async (tx) => {
    const s = await lockSession(tx, input.sessionId);
    assertCounter(actor, s);
    countMachine.assert(s.status, "SUBMITTED");
    const expected = await expectedUnits(tx, s);
    if (s.mode === "QUANTITY") return submitQuantityCount(tx, actor, s, expected);
    const entries = await tx.countEntry.findMany({
      where: { sessionId: s.id, voided: false },
      include: { unit: { select: { locationId: true, status: true } } },
      orderBy: { createdAt: "asc" },
    });
    const variances = computeVariances(
      expected,
      entries.map((e) => ({ unitId: e.unitId, serial: e.scannedSerial, unit: e.unit })),
      s.locationId,
    );
    // Variances from an earlier submission (session reopened) are superseded: mark them ignored.
    await tx.countVariance.updateMany({ where: { sessionId: s.id, resolution: null }, data: { resolution: "IGNORE" } });
    if (variances.length) {
      await tx.countVariance.createMany({
        data: variances.map((v) => ({ sessionId: s.id, unitId: v.unitId, scannedSerial: v.serial, kind: v.kind })),
      });
    }
    await tx.countSession.update({ where: { id: s.id }, data: { status: "SUBMITTED", submittedAt: new Date() } });
    await audit(tx, actor, "count.submit", "count_session", s.id, { status: "OPEN" }, {
      status: "SUBMITTED",
      expected: expected.length,
      scanned: entries.length,
      variances: variances.length,
    });
    const settings = await getSettings(tx);
    const adjustable = variances.filter((v) => v.kind !== "UNKNOWN_LABEL").length;
    const approvers = adjustable > settings.countApprovalThreshold ? await usersByRole(tx, "CEO") : await usersByRole(tx, "WAREHOUSE_MANAGER");
    await notifyUsers(tx, approvers, {
      type: "count.submitted",
      titleAr: `جرد ${s.code} مستني اعتماد`,
      bodyAr: `${s.location.nameAr} — ${variances.length} فرق`,
      link: `/counts/${s.id}`,
      event: "count.approval_needed",
      wa: { params: [s.location.nameAr, variances.length], path: `/counts/${s.id}` },
    });
    await emit(tx, { type: "count", ids: [s.id] });
    return { variances: variances.length, expected: expected.length, scanned: entries.length };
  });
}

/** DECISIONS 105: submit a quantity count; same approval rule as a scanned one (R12). */
async function submitQuantityCount(
  tx: Tx,
  actor: Actor,
  s: { id: string; code: string; locationId: string; status: string; location: { nameAr: string } },
  expected: Awaited<ReturnType<typeof expectedUnits>>,
) {
  const rows = await tx.countQuantity.findMany({ where: { sessionId: s.id } });
  const counted = new Map(rows.map((r) => [r.pieceSkuId, r.quantity]));
  const skus = [...new Set([...expected.map((u) => u.pieceSkuId), ...counted.keys()])];
  const lost = await tx.stockUnit.findMany({ where: { pieceSkuId: { in: skus }, status: "LOST" }, select: { id: true, pieceSkuId: true }, orderBy: { serial: "asc" } });
  const variances = computeQuantityVariances(expected, counted, lost);
  // What the system had, kept next to each number (pieces nobody typed are saved as 0).
  for (const sku of skus) {
    const n = expected.filter((u) => u.pieceSkuId === sku).length;
    await tx.countQuantity.upsert({
      where: { sessionId_pieceSkuId: { sessionId: s.id, pieceSkuId: sku } },
      create: { sessionId: s.id, pieceSkuId: sku, quantity: 0, expected: n, countedBy: actor.id },
      update: { expected: n },
    });
  }
  await tx.countVariance.updateMany({ where: { sessionId: s.id, resolution: null }, data: { resolution: "IGNORE" } });
  if (variances.length) {
    await tx.countVariance.createMany({ data: variances.map((v) => ({ sessionId: s.id, unitId: v.unitId, pieceSkuId: v.pieceSkuId, kind: v.kind })) });
  }
  const total = rows.reduce((a, r) => a + r.quantity, 0);
  await tx.countSession.update({ where: { id: s.id }, data: { status: "SUBMITTED", submittedAt: new Date() } });
  await audit(tx, actor, "count.submit", "count_session", s.id, { status: "OPEN" }, { status: "SUBMITTED", expected: expected.length, counted: total, variances: variances.length });
  const settings = await getSettings(tx);
  const approvers = variances.length > settings.countApprovalThreshold ? await usersByRole(tx, "CEO") : await usersByRole(tx, "WAREHOUSE_MANAGER");
  await notifyUsers(tx, approvers, {
    type: "count.submitted",
    titleAr: `جرد ${s.code} مستني اعتماد`,
    bodyAr: `${s.location.nameAr} — ${variances.length} فرق`,
    link: `/counts/${s.id}`,
    event: "count.approval_needed",
    wa: { params: [s.location.nameAr, variances.length], path: `/counts/${s.id}` },
  });
  await emit(tx, { type: "count", ids: [s.id] });
  return { variances: variances.length, expected: expected.length, scanned: total };
}

/**
 * R12 approval: WAREHOUSE_MANAGER if total |variance| ≤ threshold, otherwise CEO.
 * Approval writes COUNT_ADJUST_* movements; units are never edited directly.
 */
export async function approveCount(
  actor: Actor,
  input: { requestId: string; sessionId: string; ignore?: string[] },
) {
  assertCan(actor, "count.approve");
  return idempotent(input.requestId, actor.id, "count.approve", async (tx) => {
    const s = await lockSession(tx, input.sessionId);
    countMachine.assert(s.status, "APPROVED");
    const variances = await tx.countVariance.findMany({ where: { sessionId: s.id, resolution: null } });
    const settings = await getSettings(tx);
    const total = variances.filter((v) => v.kind !== "UNKNOWN_LABEL").length;
    const as = roleFor(actor, "count.approve");
    if (total > settings.countApprovalThreshold && as !== "CEO") {
      throw new ForbiddenError(`الفروق ${total} قطعة — أكتر من ${settings.countApprovalThreshold}، لازم مدير الشركة يعتمد`);
    }
    if (total <= settings.countApprovalThreshold && as !== "WAREHOUSE_MANAGER" && as !== "CEO") {
      throw new ForbiddenError();
    }
    const ignore = new Set(input.ignore ?? []);
    const released: { unitId: string; pieceSkuId: string }[] = [];
    let adjusted = 0;
    for (const v of variances) {
      const resolution = v.kind === "UNKNOWN_LABEL" || ignore.has(v.id) ? "IGNORE" : "ADJUST";
      if (resolution === "ADJUST" && v.kind === "EXTRA" && v.pieceSkuId) {
        // DECISIONS 105: a piece found by quantity with no lost unit behind it becomes a new unit.
        const u = await createUnit(tx, actor, {
          serial: await codes.unitSerial(tx),
          qrToken: crypto.randomUUID(),
          pieceSkuId: v.pieceSkuId,
          locationId: s.locationId,
          status: s.location.type === "BRANCH" ? "ON_DISPLAY" : "IN_STOCK",
          type: "COUNT_ADJUST_FOUND",
          refType: "count_session",
          refId: s.id,
          note: s.code,
        });
        await tx.countVariance.update({ where: { id: v.id }, data: { resolution, unitId: u.id } });
        released.push({ unitId: u.id, pieceSkuId: u.pieceSkuId });
        adjusted++;
        continue;
      }
      if (resolution === "ADJUST" && v.unitId) {
        const unit = await lockUnit(tx, v.unitId);
        const ref = { refType: "count_session", refId: s.id, note: s.code };
        if (v.kind === "MISSING") {
          if (!["IN_STOCK", "ON_DISPLAY", "DAMAGED"].includes(unit.status) || unit.locationId !== s.locationId) {
            await tx.countVariance.update({ where: { id: v.id }, data: { resolution: "IGNORE" } });
            continue;
          }
          if (unit.commitment !== "FREE") {
            const alloc = await tx.allocation.findFirst({
              where: { unitId: unit.id, isActive: true },
              include: { reservation: { include: { contract: true } } },
            });
            if (alloc) {
              await releaseAllocation(tx, actor, alloc, `مفقودة في الجرد ${s.code}`);
              await notifyUsers(tx, await branchManagers(tx, alloc.reservation.branchId), {
                type: "unit.lost",
                titleAr: `قطعة متسكّنة على عقد ${alloc.reservation.contract.contractNumber} اتسجلت مفقودة`,
                bodyAr: `${unit.serial} — العقد رجع فيه نقص، اعمل طلب تصنيع أو سكّن من المخزون`,
                link: `/contracts/${alloc.reservation.contractId}`,
              });
            }
          }
          const fresh = await lockUnit(tx, unit.id);
          await moveUnit(tx, actor, fresh, "COUNT_ADJUST_LOST", ref);
        } else if (v.kind === "WRONG_LOCATION") {
          if (!["IN_STOCK", "ON_DISPLAY", "DAMAGED"].includes(unit.status)) {
            await tx.countVariance.update({ where: { id: v.id }, data: { resolution: "IGNORE" } });
            continue;
          }
          await moveUnit(tx, actor, unit, "COUNT_RELOCATE", { ...ref, toLocationId: s.locationId });
        } else if (v.kind === "UNEXPECTED") {
          if (unit.status === "LOST") {
            await moveUnit(tx, actor, unit, "COUNT_ADJUST_FOUND", { ...ref, toLocationId: s.locationId });
            released.push({ unitId: unit.id, pieceSkuId: unit.pieceSkuId });
          } else {
            await tx.countVariance.update({ where: { id: v.id }, data: { resolution: "IGNORE" } });
            continue;
          }
        }
        adjusted++;
      }
      await tx.countVariance.update({ where: { id: v.id }, data: { resolution } });
    }
    await tx.countSession.update({
      where: { id: s.id },
      data: { status: "APPROVED", approvedBy: actor.id, approvedAt: new Date() },
    });
    await audit(tx, actor, "count.approve", "count_session", s.id, { status: "SUBMITTED" }, { status: "APPROVED", adjusted });
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "count", ids: [s.id] });
    await emit(tx, { type: "stock" });
    return { adjusted };
  });
}

/** Send a submitted session back for recounting, or cancel it. */
export async function reopenOrCancelCount(
  actor: Actor,
  input: { requestId: string; sessionId: string; to: "OPEN" | "CANCELLED" },
) {
  assertCan(actor, "count.manage");
  return idempotent(input.requestId, actor.id, `count.${input.to}`, async (tx) => {
    const s = await lockSession(tx, input.sessionId);
    countMachine.assert(s.status, input.to);
    await tx.countSession.update({ where: { id: s.id }, data: { status: input.to } });
    await audit(tx, actor, `count.${input.to.toLowerCase()}`, "count_session", s.id, { status: s.status }, { status: input.to });
    await emit(tx, { type: "count", ids: [s.id] });
    return { ok: true };
  });
}

/** Movements on the session's location since it opened (shown as warnings to the approver). */
export async function movementsDuringSession(sessionId: string) {
  const s = await prisma.countSession.findUnique({ where: { id: sessionId } });
  if (!s) return [];
  return prisma.stockMovement.findMany({
    where: {
      createdAt: { gte: s.createdAt, ...(s.approvedAt ? { lte: s.approvedAt } : {}) },
      OR: [{ fromLocationId: s.locationId }, { toLocationId: s.locationId }],
      type: { notIn: ["COUNT_ADJUST_LOST", "COUNT_ADJUST_FOUND", "COUNT_RELOCATE"] },
    },
    include: { unit: { select: { serial: true, pieceSku: { select: { pieceType: { select: { nameAr: true } }, variant: { select: { model: { select: { nameAr: true } }, finish: { select: { nameAr: true } } } } } } } } },
    orderBy: { id: "desc" },
    take: 100,
  });
}
